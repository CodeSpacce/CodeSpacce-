import {
  ApiClientError,
  apiRequest,
  compilerRequest,
  getApiBaseUrl,
  getCompilerBaseUrl,
  isApiConfigured,
  isCompilerApiConfigured,
} from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type {
  CompilerExecutionStatus,
  CompilerRunResult,
  LanguageId,
  WorkspaceFile,
  WorkspaceProblem,
} from '../types/workspace';
import {
  extractBackendMemoryMetrics,
  formatMemoryValue,
  normalizeExecutionMemoryKb,
} from '../utils/executionMetrics';

export { formatMemoryValue, normalizeExecutionMemoryKb };

export type ServerCompilerLanguage =
  | 'c'
  | 'cpp'
  | 'python'
  | 'java'
  | 'javascript'
  | 'php'
  | 'ruby'
  | 'go';

export type CompilerApiLanguage = ServerCompilerLanguage;

export interface CompilerExecutePayload {
  language: ServerCompilerLanguage;
  source_code?: string;
  entry_point?: string;
  files?: Array<{ path: string; content: string }>;
  stdin: string;
  project_id?: number;
}

export interface CompilerExecuteOptions {
  signal?: AbortSignal;
  accessToken?: string | null;
  projectId?: number | null;
  entryPoint?: string;
  files?: Array<{ path: string; content: string }>;
}

export interface BackendExecutionResponse {
  status: string;
  stdout?: string;
  stderr?: string;
  compile_output?: string;
  time?: number | null;
  memory?: number | null;
}

const COMPILER_PROXY_TIMEOUT_MS = 95_000;

const COMPILER_API_LANGUAGES = new Set<LanguageId>([
  'c',
  'cpp',
  'python',
  'java',
  'php',
  'ruby',
  'go',
]);

export function isRemoteCompiledFile(
  file: Pick<WorkspaceFile, 'languageId' | 'compilerVersion'>
): boolean {
  if (COMPILER_API_LANGUAGES.has(file.languageId)) {
    return true;
  }
  return file.languageId === 'javascript' && !file.compilerVersion.startsWith('Browser JS');
}

function checkBalancedDelimiters(file: WorkspaceFile): WorkspaceProblem[] {
  const problems: WorkspaceProblem[] = [];
  const stack: Array<{ char: string; line: number; col: number }> = [];
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const closing: Record<string, string> = { ')': '(', '}': '{', ']': '[' };

  const lines = file.content.split('\n');
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    let inString: string | null = null;
    for (let colIdx = 0; colIdx < line.length; colIdx += 1) {
      const ch = line[colIdx];
      const prev = colIdx > 0 ? line[colIdx - 1] : '';

      if (inString) {
        if (ch === inString && prev !== '\\') {
          inString = null;
        }
        continue;
      }

      if (ch === '"' || ch === "'") {
        inString = ch;
        continue;
      }

      if (ch === '/' && line[colIdx + 1] === '/') {
        break;
      }

      if (ch in pairs) {
        stack.push({ char: ch, line: lineIdx + 1, col: colIdx + 1 });
      } else if (ch in closing) {
        const top = stack.pop();
        if (!top || top.char !== closing[ch]) {
          problems.push({
            id: `prob-${file.id}-${lineIdx}-${colIdx}`,
            fileId: file.id,
            fileName: file.name,
            line: lineIdx + 1,
            column: colIdx + 1,
            severity: 'error',
            message: `Syntax check: unexpected '${ch}'`,
            origin: 'compiler',
            sourceLabel: 'Compiler',
          });
        }
      }
    }
  }

  for (const unclosed of stack) {
    problems.push({
      id: `prob-unclosed-${file.id}-${unclosed.line}-${unclosed.col}`,
      fileId: file.id,
      fileName: file.name,
      line: unclosed.line,
      column: unclosed.col,
      severity: 'error',
      message: `Syntax check: unclosed '${unclosed.char}'`,
      origin: 'compiler',
      sourceLabel: 'Compiler',
    });
  }

  return problems;
}

function parseDiagnosticProblems(
  file: WorkspaceFile,
  text: string,
  severity: 'error' | 'warning' = 'error'
): WorkspaceProblem[] {
  if (!text.trim()) return [];
  const problems: WorkspaceProblem[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const cStyleMatch = rawLine.match(
      /^(?:.*[/\\])?([^:\s]+):(\d+):(?:(\d+):)?\s*(?:(warning|error|note):\s*)?(.+)$/i
    );
    if (cStyleMatch) {
      const line = Math.max(1, Number.parseInt(cStyleMatch[2], 10));
      const column = cStyleMatch[3] ? Math.max(1, Number.parseInt(cStyleMatch[3], 10)) : 1;
      const kind = (cStyleMatch[4] ?? '').toLowerCase();
      const message = cStyleMatch[5].trim();
      const mappedSeverity = kind === 'warning' || kind === 'note' ? 'warning' : severity;
      const key = `${line}:${column}:${message}`;
      if (!seen.has(key) && message) {
        seen.add(key);
        problems.push({
          id: `prob-remote-${file.id}-${line}-${column}-${problems.length}`,
          fileId: file.id,
          fileName: file.name,
          line,
          column,
          severity: mappedSeverity,
          message,
          origin: 'compiler',
          sourceLabel: 'Compiler',
        });
      }
      continue;
    }

    const pyMatch = rawLine.match(/File\s+"[^"]+",\s+line\s+(\d+)/i);
    if (pyMatch) {
      const line = Math.max(1, Number.parseInt(pyMatch[1], 10));
      const key = `${line}:1:py-trace`;
      if (!seen.has(key)) {
        seen.add(key);
        problems.push({
          id: `prob-remote-${file.id}-${line}-1-${problems.length}`,
          fileId: file.id,
          fileName: file.name,
          line,
          column: 1,
          severity,
          message: rawLine.trim(),
          origin: 'compiler',
          sourceLabel: 'Compiler',
        });
      }
      continue;
    }

    const phpMatch = rawLine.match(/\bin\s+\S+\s+on\s+line\s+(\d+)\b/i);
    if (phpMatch) {
      const line = Math.max(1, Number.parseInt(phpMatch[1], 10));
      const key = `${line}:1:php-err`;
      if (!seen.has(key)) {
        seen.add(key);
        problems.push({
          id: `prob-remote-${file.id}-${line}-1-${problems.length}`,
          fileId: file.id,
          fileName: file.name,
          line,
          column: 1,
          severity,
          message: rawLine.trim(),
          origin: 'compiler',
          sourceLabel: 'Compiler',
        });
      }
    }
  }

  return problems;
}

function extractMockPrintedOutput(file: WorkspaceFile, stdin: string): string {
  const lines = file.content.split('\n');
  const outputs: string[] = [];
  const stdinTokens = stdin.trim() ? stdin.trim().split(/\s+/) : [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;

    if (
      trimmed.includes('cout') ||
      trimmed.includes('printf') ||
      trimmed.includes('print(') ||
      trimmed.includes('console.log') ||
      trimmed.includes('System.out.print')
    ) {
      const stringMatches = [...trimmed.matchAll(/"([^"]*)"|'([^']*)'/g)];
      if (stringMatches.length > 0) {
        const combined = stringMatches
          .map((m) => (m[1] ?? m[2] ?? '').replace(/\\n/g, ''))
          .join('');
        if (combined) outputs.push(combined);
      }
    }
  }

  if (outputs.length === 0) {
    outputs.push(`Simulated run for ${file.name} (${file.compilerVersion}) completed.`);
  }

  if (stdinTokens.length > 0) {
    outputs.push(`[Mock stdin received: ${stdinTokens.join(', ')}]`);
  }

  return outputs.join('\n');
}

function parseStdinLines(stdin: string): string[] {
  if (!stdin) return [];
  const normalized = stdin.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (normalized.endsWith('\n') && lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

/**
 * Evaluates JavaScript in a sandboxed browser function scope with buffered stdin support.
 * Interactive TTY streaming or Node.js APIs (`process.stdin`, `fs.readFileSync(0)`) are not
 * supported in browser execution and require selecting `Node.js v24.24.0 (Compiler API)`.
 */
export function executeLocalJavascript(
  file: WorkspaceFile,
  stdin = ''
): {
  stdout: string;
  stderr: string;
  problems: WorkspaceProblem[];
} {
  const logs: string[] = [];
  const stdinLines = parseStdinLines(stdin);
  let cursor = 0;

  const capturedConsole = {
    log: (...args: unknown[]) => logs.push(args.map((a) => String(a)).join(' ')),
    info: (...args: unknown[]) => logs.push(args.map((a) => String(a)).join(' ')),
    warn: (...args: unknown[]) => logs.push(`[warn] ${args.map((a) => String(a)).join(' ')}`),
    error: (...args: unknown[]) => logs.push(`[error] ${args.map((a) => String(a)).join(' ')}`),
  };

  const promptReader = (_message?: string): string | null => {
    if (cursor >= stdinLines.length) return null;
    const line = stdinLines[cursor];
    cursor += 1;
    return line;
  };

  const readlineReader = (): string => {
    const next = promptReader();
    return next ?? '';
  };

  const blockedRuntimeGlobal = (name: string) =>
    new Proxy(
      function blockedGlobal() {
        throw new ReferenceError(`${name} is not defined`);
      },
      {
        get() {
          throw new ReferenceError(`${name} is not defined`);
        },
        apply() {
          throw new ReferenceError(`${name} is not defined`);
        },
        construct() {
          throw new ReferenceError(`${name} is not defined`);
        },
      }
    );

  try {
    const fn = new Function(
      'console',
      'prompt',
      'readline',
      'stdin',
      'process',
      'require',
      'Buffer',
      file.content
    );
    fn(
      capturedConsole,
      promptReader,
      readlineReader,
      stdin,
      blockedRuntimeGlobal('process'),
      blockedRuntimeGlobal('require'),
      blockedRuntimeGlobal('Buffer')
    );
    return {
      stdout: logs.join('\n') || '(No console output)',
      stderr: '',
      problems: [],
    };
  } catch (error) {
    const baseMessage = error instanceof Error ? error.message : 'JavaScript execution error';
    const needsNodeHint =
      /\b(?:process|require|fs|Buffer)\b/i.test(baseMessage) &&
      baseMessage.toLowerCase().includes('not defined');
    const message = needsNodeHint
      ? `${baseMessage}\nTip: Browser JS supports buffered stdin via prompt(), readline(), or stdin. Select "Node.js v24.24.0 (Compiler API)" for Node.js process.stdin/fs streams.`
      : baseMessage;
    return {
      stdout: logs.join('\n'),
      stderr: message,
      problems: [
        {
          id: `prob-js-${Date.now()}`,
          fileId: file.id,
          fileName: file.name,
          line: 1,
          column: 1,
          severity: 'error',
          message: baseMessage,
          origin: 'compiler',
          sourceLabel: 'Browser JS',
        },
      ],
    };
  }
}

function executeBrowserRuntime(file: WorkspaceFile, stdin: string): CompilerRunResult | null {
  const startedAt = performance.now();

  if (file.languageId === 'html') {
    const durationMs = Math.round(performance.now() - startedAt);
    return {
      isMock: false,
      executionSource: 'browser-runtime',
      status: 'success',
      executionStatus: 'accepted',
      stdout: 'Rendered HTML5 preview in sandboxed browser iframe.',
      stderr: '',
      compileOutput: '',
      durationMs,
      memoryKb: null,
      compilerVersion: file.compilerVersion,
      problems: [],
      previewHtml: file.content,
    };
  }

  if (file.languageId === 'css') {
    const problems = checkBalancedDelimiters(file);
    const durationMs = Math.round(performance.now() - startedAt);
    if (problems.length > 0) {
      return {
        isMock: false,
        executionSource: 'browser-runtime',
        status: 'error',
        executionStatus: 'compilation_error',
        stdout: '',
        stderr: '',
        compileOutput: problems
          .map((p) => `${p.fileName}:${p.line}:${p.column}: ${p.message}`)
          .join('\n'),
        durationMs,
        memoryKb: null,
        compilerVersion: file.compilerVersion,
        problems,
      };
    }

    return {
      isMock: false,
      executionSource: 'browser-runtime',
      status: 'success',
      executionStatus: 'accepted',
      stdout: 'CSS syntax check passed and rendered in browser preview iframe.',
      stderr: '',
      compileOutput: '',
      durationMs,
      memoryKb: null,
      compilerVersion: file.compilerVersion,
      problems: [],
      previewHtml: `<!doctype html><html><head><style>${file.content}</style></head><body style="padding:16px;font-family:system-ui,sans-serif;"><div class="workspace-card">CSS Preview Target (.workspace-card)</div></body></html>`,
    };
  }

  if (file.languageId === 'javascript' && file.compilerVersion.startsWith('Browser JS')) {
    const jsResult = executeLocalJavascript(file, stdin);
    const durationMs = Math.round(performance.now() - startedAt);
    return {
      isMock: false,
      executionSource: 'browser-runtime',
      status: jsResult.stderr ? 'error' : 'success',
      executionStatus: jsResult.stderr ? 'runtime_error' : 'accepted',
      stdout: jsResult.stdout,
      stderr: jsResult.stderr,
      compileOutput: '',
      durationMs,
      memoryKb: null,
      compilerVersion: file.compilerVersion,
      problems: jsResult.problems,
    };
  }

  return null;
}

/**
 * Offline fallback mock execution adapter used ONLY when neither the backend
 * compiler proxy nor a standalone compiler URL is configured.
 */
async function runMockCompilerAdapter(
  file: WorkspaceFile,
  stdin: string
): Promise<CompilerRunResult> {
  const startedAt = performance.now();
  await new Promise((resolve) => window.setTimeout(resolve, 260));

  const problems = checkBalancedDelimiters(file);
  const durationMs = Math.round(performance.now() - startedAt);

  if (problems.length > 0) {
    return {
      isMock: true,
      executionSource: 'mock-adapter',
      status: 'error',
      executionStatus: 'compilation_error',
      stdout: '',
      stderr: '',
      compileOutput: problems
        .map((p) => `${p.fileName}:${p.line}:${p.column}: ${p.message}`)
        .join('\n'),
      durationMs,
      memoryKb: null,
      compilerVersion: file.compilerVersion,
      problems,
    };
  }

  return {
    isMock: true,
    executionSource: 'mock-adapter',
    status: 'success',
    executionStatus: 'accepted',
    stdout: extractMockPrintedOutput(file, stdin),
    stderr: '',
    compileOutput: '',
    durationMs,
    memoryKb: null,
    compilerVersion: file.compilerVersion,
    problems: [],
  };
}

const VALID_BACKEND_STATUSES = new Set<CompilerExecutionStatus>([
  'accepted',
  'compilation_error',
  'runtime_error',
  'time_limit_exceeded',
  'docker_unavailable',
  'internal_error',
]);

export function normalizeBackendResponse(
  raw: unknown,
  file: WorkspaceFile
): CompilerRunResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      isMock: false,
      executionSource: 'error',
      status: 'error',
      executionStatus: 'invalid_response',
      stdout: '',
      stderr: 'Compiler service returned an invalid response payload.',
      compileOutput: '',
      durationMs: null,
      memoryKb: null,
      compilerVersion: file.compilerVersion,
      problems: [],
    };
  }

  const record = raw as Record<string, unknown>;
  if (typeof record.status !== 'string' || !record.status.trim()) {
    return {
      isMock: false,
      executionSource: 'error',
      status: 'error',
      executionStatus: 'invalid_response',
      stdout: '',
      stderr: 'Compiler service response is missing a valid execution status.',
      compileOutput: '',
      durationMs: null,
      memoryKb: null,
      compilerVersion: file.compilerVersion,
      problems: [],
    };
  }

  const rawStatus = record.status.trim().toLowerCase() as CompilerExecutionStatus;
  const executionStatus: CompilerExecutionStatus = VALID_BACKEND_STATUSES.has(rawStatus)
    ? rawStatus
    : 'internal_error';

  const stdout = typeof record.stdout === 'string' ? record.stdout : '';
  const stderr = typeof record.stderr === 'string' ? record.stderr : '';
  const compileOutput = typeof record.compile_output === 'string' ? record.compile_output : '';

  const durationMs =
    typeof record.time === 'number' && Number.isFinite(record.time) && record.time >= 0
      ? Math.round(record.time * 1000)
      : null;

  const { memoryKb, peakMemoryKb } = extractBackendMemoryMetrics(record);

  const isSuccess = executionStatus === 'accepted';
  const problems = [
    ...parseDiagnosticProblems(file, compileOutput, 'error'),
    ...parseDiagnosticProblems(file, stderr, 'error'),
  ];

  return {
    isMock: false,
    executionSource: 'compiler-api',
    status: isSuccess ? 'success' : 'error',
    executionStatus,
    stdout,
    stderr,
    compileOutput,
    durationMs,
    memoryKb,
    peakMemoryKb,
    compilerVersion: file.compilerVersion,
    problems,
  };
}

export const CLIENT_CANCELLED_NOTICE =
  'Execution cancelled in the browser (client-side only). The compiler service does not expose a server-side process or container termination endpoint; if execution had already started on the server, it cannot be halted remotely.';

export function createCancelledCompilerResult(
  file: WorkspaceFile,
  detail?: string
): CompilerRunResult {
  return {
    isMock: false,
    executionSource: 'error',
    status: 'error',
    executionStatus: 'cancelled',
    stdout: '',
    stderr: detail?.trim() || CLIENT_CANCELLED_NOTICE,
    compileOutput: '',
    durationMs: null,
    memoryKb: null,
    compilerVersion: file.compilerVersion,
    problems: [],
  };
}

export function mapCompilerClientError(
  error: unknown,
  file: WorkspaceFile,
  context: { viaProxy?: boolean } = {}
): CompilerRunResult {
  if (error instanceof ApiClientError) {
    let executionStatus: CompilerExecutionStatus = 'internal_error';
    let message = error.message;

    if (error.code === 'CANCELLED') {
      return createCancelledCompilerResult(file, CLIENT_CANCELLED_NOTICE);
    }

    if (error.code === 'TIMEOUT') {
      executionStatus = 'timeout';
      message = 'Compiler request timed out before execution finished.';
    } else if (error.code === 'NETWORK_ERROR') {
      executionStatus = 'service_unavailable';
      const url = context.viaProxy
        ? getApiBaseUrl() || 'backend compiler proxy'
        : getCompilerBaseUrl() || 'configured compiler service';
      message = context.viaProxy
        ? `Backend compiler proxy (${url}) is unavailable. Ensure the backend (:8000) and compiler engine (:8001) are running.`
        : `Compiler execution service (${url}) is unavailable. Ensure the compiler engine is running on port 8001.`;
    } else if (error.code === 'INVALID_RESPONSE') {
      executionStatus = 'invalid_response';
    } else if (error.code === 'VALIDATION_ERROR') {
      executionStatus = 'validation_error';
    } else if (error.code === 'NOT_FOUND') {
      executionStatus = 'internal_error';
      message = context.viaProxy
        ? `Compiler proxy endpoint (${API_ENDPOINTS.compilerProxy.execute}) returned 404 Not Found. Verify backend compiler routes are mounted.`
        : `Compiler endpoint (${API_ENDPOINTS.compiler.execute}) returned 404 Not Found. Verify VITE_COMPILER_API_BASE_URL points to the Compiler Engine (:8001).`;
    }

    return {
      isMock: false,
      executionSource: 'error',
      status: 'error',
      executionStatus,
      stdout: '',
      stderr: message,
      compileOutput: '',
      durationMs: null,
      memoryKb: null,
      compilerVersion: file.compilerVersion,
      problems: [],
    };
  }

  return {
    isMock: false,
    executionSource: 'error',
    status: 'error',
    executionStatus: 'internal_error',
    stdout: '',
    stderr:
      error instanceof Error
        ? error.message
        : 'Compiler execution encountered an unexpected error.',
    compileOutput: '',
    durationMs: null,
    memoryKb: null,
    compilerVersion: file.compilerVersion,
    problems: [],
  };
}

function buildExecutePayload(
  file: WorkspaceFile,
  stdin: string,
  options: CompilerExecuteOptions,
  includeProjectId: boolean
): CompilerExecutePayload {
  const payload: CompilerExecutePayload = {
    language: file.languageId as ServerCompilerLanguage,
    stdin,
  };

  if (options.files && options.files.length > 0 && options.entryPoint?.trim()) {
    payload.entry_point = options.entryPoint.trim();
    payload.files = options.files;
  } else {
    payload.source_code = file.content;
  }

  if (
    includeProjectId &&
    typeof options.projectId === 'number' &&
    Number.isInteger(options.projectId) &&
    options.projectId >= 1
  ) {
    payload.project_id = options.projectId;
  }

  return payload;
}

export const compilerService = {
  isCompilerEngineConfigured(): boolean {
    return isCompilerApiConfigured() || isApiConfigured();
  },

  getCompilerEngineUrl(): string {
    return getCompilerBaseUrl() || getApiBaseUrl();
  },

  async checkHealth(
    options: CompilerExecuteOptions = {}
  ): Promise<{ status: string; service?: string; docker_available?: boolean }> {
    if (isApiConfigured() && options.accessToken) {
      return apiRequest<{ status: string; service?: string; docker_available?: boolean }>(
        API_ENDPOINTS.compilerProxy.health,
        {
          method: 'GET',
          signal: options.signal,
          credentials: 'include',
          headers: { Authorization: `Bearer ${options.accessToken}` },
        }
      );
    }
    return compilerRequest<{ status: string; service?: string; docker_available?: boolean }>(
      API_ENDPOINTS.compiler.health,
      { method: 'GET', signal: options.signal }
    );
  },

  async fetchSupportedLanguages(options: CompilerExecuteOptions = {}): Promise<string[]> {
    const useBackendProxy = Boolean(isApiConfigured() && options.accessToken);
    const response = useBackendProxy
      ? await apiRequest<{ languages?: unknown }>(API_ENDPOINTS.compilerProxy.languages, {
          method: 'GET',
          signal: options.signal,
          credentials: 'include',
          headers: { Authorization: `Bearer ${options.accessToken}` },
        })
      : await compilerRequest<{ languages?: unknown }>(API_ENDPOINTS.compiler.languages, {
          method: 'GET',
          signal: options.signal,
        });

    if (!Array.isArray(response?.languages)) {
      return [];
    }
    return response.languages.filter((lang): lang is string => typeof lang === 'string');
  },

  async execute(
    file: WorkspaceFile,
    stdin: string,
    options: CompilerExecuteOptions = {}
  ): Promise<CompilerRunResult> {
    if (options.signal?.aborted) {
      return createCancelledCompilerResult(file, CLIENT_CANCELLED_NOTICE);
    }

    const hasMultiFile = Boolean(options.files && options.files.length > 0 && options.entryPoint?.trim());
    if (!hasMultiFile && !file.content.trim()) {
      return {
        isMock: false,
        executionSource: 'error',
        status: 'error',
        executionStatus: 'validation_error',
        stdout: '',
        stderr: `${file.name}: Source code cannot be empty or whitespace only.`,
        compileOutput: '',
        durationMs: null,
        memoryKb: null,
        compilerVersion: file.compilerVersion,
        problems: [
          {
            id: `prob-empty-${file.id}`,
            fileId: file.id,
            fileName: file.name,
            line: 1,
            column: 1,
            severity: 'warning',
            message: 'Source file is empty.',
            origin: 'compiler',
            sourceLabel: 'Compiler',
          },
        ],
      };
    }

    if (options.signal?.aborted) {
      return createCancelledCompilerResult(file, CLIENT_CANCELLED_NOTICE);
    }
    const browserResult = hasMultiFile ? null : executeBrowserRuntime(file, stdin);
    if (browserResult) {
      return browserResult;
    }

    if (isRemoteCompiledFile(file)) {
      const useBackendProxy = Boolean(isApiConfigured() && options.accessToken);

      if (useBackendProxy) {
        const proxyPayload = buildExecutePayload(file, stdin, options, true);
        try {
          const response = await apiRequest<BackendExecutionResponse>(
            API_ENDPOINTS.compilerProxy.execute,
            {
              method: 'POST',
              timeoutMs: COMPILER_PROXY_TIMEOUT_MS,
              signal: options.signal,
              credentials: 'include',
              headers: {
                Authorization: `Bearer ${options.accessToken}`,
              },
              body: JSON.stringify(proxyPayload),
            }
          );
          return normalizeBackendResponse(response, file);
        } catch (error) {
          // Security invariant: never bypass the authenticated backend proxy by falling back to :8001.
          return mapCompilerClientError(error, file, { viaProxy: true });
        }
      }

      if (isCompilerApiConfigured()) {
        const directPayload = buildExecutePayload(file, stdin, options, false);
        try {
          const response = await compilerRequest<BackendExecutionResponse>(
            API_ENDPOINTS.compiler.execute,
            {
              method: 'POST',
              timeoutMs: COMPILER_PROXY_TIMEOUT_MS,
              signal: options.signal,
              body: JSON.stringify(directPayload),
            }
          );
          return normalizeBackendResponse(response, file);
        } catch (error) {
          return mapCompilerClientError(error, file, { viaProxy: false });
        }
      }
    }

    if (options.signal?.aborted) {
      return createCancelledCompilerResult(file, CLIENT_CANCELLED_NOTICE);
    }

    return runMockCompilerAdapter(file, stdin);
  },

  async submitAsync(
    file: WorkspaceFile,
    stdin: string,
    options: CompilerExecuteOptions = {}
  ): Promise<{ job_id: string; status: string }> {
    const useBackendProxy = Boolean(isApiConfigured() && options.accessToken);

    if (useBackendProxy) {
      const payload = buildExecutePayload(file, stdin, options, true);
      return apiRequest<{ job_id: string; status: string }>(
        API_ENDPOINTS.compilerProxy.executeAsync,
        {
          method: 'POST',
          timeoutMs: COMPILER_PROXY_TIMEOUT_MS,
          signal: options.signal,
          credentials: 'include',
          headers: { Authorization: `Bearer ${options.accessToken}` },
          body: JSON.stringify(payload),
        }
      );
    }

    const payload = buildExecutePayload(file, stdin, options, false);
    return compilerRequest<{ job_id: string; status: string }>(
      API_ENDPOINTS.compiler.executeAsync,
      {
        method: 'POST',
        timeoutMs: COMPILER_PROXY_TIMEOUT_MS,
        signal: options.signal,
        body: JSON.stringify(payload),
      }
    );
  },

  async getJobStatus(
    jobId: string,
    options: CompilerExecuteOptions = {}
  ): Promise<{ job_id: string; status: string; result?: BackendExecutionResponse | null }> {
    if (isApiConfigured() && options.accessToken) {
      return apiRequest(API_ENDPOINTS.compilerProxy.executionStatus(jobId), {
        method: 'GET',
        signal: options.signal,
        credentials: 'include',
        headers: { Authorization: `Bearer ${options.accessToken}` },
      });
    }

    return compilerRequest(API_ENDPOINTS.compiler.executionStatus(jobId), {
      method: 'GET',
      signal: options.signal,
    });
  },
};
