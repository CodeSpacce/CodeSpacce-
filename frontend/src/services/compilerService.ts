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

export type ServerCompilerLanguage =
  | 'c'
  | 'cpp'
  | 'python'
  | 'java'
  | 'javascript'
  | 'php'
  | 'ruby'
  | 'go';

export interface CompilerExecutePayload {
  language: ServerCompilerLanguage;
  source_code?: string;
  entry_point?: string;
  files?: Array<{ path: string; content: string }>;
  stdin: string;
  project_id?: number;
}

export interface CompilerExecuteOptions {
  accessToken?: string | null;
  projectId?: number | null;
}

export interface BackendExecutionResponse {
  status: string;
  stdout?: string;
  stderr?: string;
  compile_output?: string;
  time?: number | null;
  memory?: number | null;
}

const COMPILER_API_LANGUAGES = new Set<LanguageId>([
  'c',
  'cpp',
  'python',
  'java',
  'javascript',
  'php',
  'ruby',
  'go',
]);

function isRemoteCompiledLanguage(
  languageId: LanguageId
): languageId is ServerCompilerLanguage {
  return COMPILER_API_LANGUAGES.has(languageId);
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
    // Matches GCC/Clang/Java lines like: main.c:4:12: error: expected ';'
    // or Main.java:3: error: ';' expected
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

    // Matches Python traceback lines like: File "main.py", line 2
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

function executeLocalJavascript(file: WorkspaceFile): {
  stdout: string;
  stderr: string;
  problems: WorkspaceProblem[];
} {
  const logs: string[] = [];
  const capturedConsole = {
    log: (...args: unknown[]) => logs.push(args.map((a) => String(a)).join(' ')),
    info: (...args: unknown[]) => logs.push(args.map((a) => String(a)).join(' ')),
    warn: (...args: unknown[]) => logs.push(`[warn] ${args.map((a) => String(a)).join(' ')}`),
    error: (...args: unknown[]) => logs.push(`[error] ${args.map((a) => String(a)).join(' ')}`),
  };

  try {
    const fn = new Function('console', file.content);
    fn(capturedConsole);
    return {
      stdout: logs.join('\n') || '(No console output)',
      stderr: '',
      problems: [],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'JavaScript execution error';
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
          message,
          origin: 'compiler',
          sourceLabel: 'Browser JS',
        },
      ],
    };
  }
}

function executeBrowserRuntime(file: WorkspaceFile): CompilerRunResult | null {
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
    const jsResult = executeLocalJavascript(file);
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
 * Offline fallback mock execution adapter used ONLY when VITE_COMPILER_API_BASE_URL
 * is unconfigured (or when Node.js Simulated compiler option is explicitly chosen).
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

function normalizeBackendResponse(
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

  const memoryKb =
    typeof record.memory === 'number' && Number.isFinite(record.memory) && record.memory >= 0
      ? Math.round(record.memory)
      : null;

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
    compilerVersion: file.compilerVersion,
    problems,
  };
}

export function mapCompilerClientError(
  error: unknown,
  file: WorkspaceFile
): CompilerRunResult {
  if (error instanceof ApiClientError) {
    let executionStatus: CompilerExecutionStatus = 'internal_error';
    let message = error.message;

    if (error.code === 'TIMEOUT') {
      executionStatus = 'timeout';
      message = 'Compiler request timed out before execution finished.';
    } else if (error.code === 'NETWORK_ERROR') {
      executionStatus = 'service_unavailable';
      const url = getCompilerBaseUrl() || 'configured compiler service';
      message = `Compiler execution service (${url}) is unavailable. Ensure the compiler engine is running on port 8001.`;
    } else if (error.code === 'INVALID_RESPONSE') {
      executionStatus = 'invalid_response';
    } else if (error.code === 'VALIDATION_ERROR' || error.code === 'BAD_REQUEST') {
      executionStatus = 'validation_error';
    } else if (error.code === 'NOT_FOUND') {
      executionStatus = 'internal_error';
      message = `Compiler endpoint (${API_ENDPOINTS.compiler.execute}) returned 404 Not Found. Verify VITE_COMPILER_API_BASE_URL points to the Compiler Engine (:8001).`;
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

export const compilerService = {
  isCompilerEngineConfigured(): boolean {
    return isCompilerApiConfigured() || isApiConfigured();
  },

  getCompilerEngineUrl(): string {
    return getCompilerBaseUrl() || getApiBaseUrl();
  },

  async checkHealth(options: CompilerExecuteOptions = {}): Promise<{ status: string; service?: string }> {
    if (isApiConfigured() && options.accessToken) {
      return apiRequest<{ status: string; service?: string }>(
        API_ENDPOINTS.compilerProxy.health,
        {
          method: 'GET',
          credentials: 'include',
          headers: { Authorization: `Bearer ${options.accessToken}` },
        }
      );
    }
    return compilerRequest<{ status: string; service?: string }>(
      API_ENDPOINTS.compiler.health,
      { method: 'GET' }
    );
  },

  async execute(
    file: WorkspaceFile,
    stdin: string,
    options: CompilerExecuteOptions = {}
  ): Promise<CompilerRunResult> {
    if (!file.content.trim()) {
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

    // Preserve Browser JS and HTML/CSS live browser execution regardless of backend config
    const browserResult = executeBrowserRuntime(file);
    if (browserResult) {
      return browserResult;
    }

    if (isRemoteCompiledLanguage(file.languageId)) {
      const payload: CompilerExecutePayload = {
        language: file.languageId,
        source_code: file.content,
        stdin,
      };
      const useBackendProxy = Boolean(isApiConfigured() && options.accessToken);

      if (useBackendProxy) {
        if (typeof options.projectId === 'number' && Number.isInteger(options.projectId) && options.projectId >= 1) {
          payload.project_id = options.projectId;
        }
        try {
          const response = await apiRequest<BackendExecutionResponse>(
            API_ENDPOINTS.compilerProxy.execute,
            {
              method: 'POST',
              timeoutMs: 95_000,
              credentials: 'include',
              headers: {
                Authorization: `Bearer ${options.accessToken}`,
              },
              body: JSON.stringify(payload),
            }
          );
          return normalizeBackendResponse(response, file);
        } catch (error) {
          return mapCompilerClientError(error, file);
        }
      }

      if (isCompilerApiConfigured()) {
        try {
          const response = await compilerRequest<BackendExecutionResponse>(
            API_ENDPOINTS.compiler.execute,
            {
              method: 'POST',
              body: JSON.stringify(payload),
            }
          );
          return normalizeBackendResponse(response, file);
        } catch (error) {
          return mapCompilerClientError(error, file);
        }
      }
    }

    // Offline fallback only when no compiler or backend proxy URL is configured
    return runMockCompilerAdapter(file, stdin);
  },

  async submitAsync(
    file: WorkspaceFile,
    stdin: string,
    options: CompilerExecuteOptions = {}
  ): Promise<{ job_id: string; status: string }> {
    const language = isRemoteCompiledLanguage(file.languageId) ? file.languageId : 'python';
    const payload: CompilerExecutePayload = {
      language,
      source_code: file.content,
      stdin,
    };
    if (isApiConfigured() && options.accessToken) {
      return apiRequest<{ job_id: string; status: string }>(
        API_ENDPOINTS.compilerProxy.executeAsync,
        {
          method: 'POST',
          credentials: 'include',
          headers: { Authorization: `Bearer ${options.accessToken}` },
          body: JSON.stringify(payload),
        }
      );
    }
    return compilerRequest<{ job_id: string; status: string }>(
      API_ENDPOINTS.compiler.executeAsync,
      {
        method: 'POST',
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
        credentials: 'include',
        headers: { Authorization: `Bearer ${options.accessToken}` },
      });
    }
    return compilerRequest(API_ENDPOINTS.compiler.executionStatus(jobId), {
      method: 'GET',
    });
  },
};
