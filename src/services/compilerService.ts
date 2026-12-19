import { apiRequest, isApiConfigured } from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type {
  CompilerRunResult,
  LanguageId,
  WorkspaceFile,
  WorkspaceProblem,
} from '../types/workspace';

export interface CompilerExecutePayload {
  languageId: LanguageId;
  compilerVersion: string;
  fileName: string;
  code: string;
  stdin: string;
}

function checkBalancedDelimiters(
  file: WorkspaceFile
): WorkspaceProblem[] {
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

function extractMockPrintedOutput(file: WorkspaceFile, stdin: string): string {
  const lines = file.content.split('\n');
  const outputs: string[] = [];
  const stdinTokens = stdin.trim() ? stdin.trim().split(/\s+/) : [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;

    // Match string literals inside cout, printf, print, console.log, System.out.println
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
          sourceLabel: 'Compiler',
        },
      ],
    };
  }
}

/**
 * Clearly separated mock execution adapter for Phase 2 UI development.
 * Never pretends to be a remote server compiler.
 */
async function runMockCompilerAdapter(
  file: WorkspaceFile,
  stdin: string
): Promise<CompilerRunResult> {
  const startedAt = performance.now();
  await new Promise((resolve) => window.setTimeout(resolve, 420));

  if (!file.content.trim()) {
    const durationMs = Math.round(performance.now() - startedAt);
    return {
      isMock: true,
      status: 'error',
      stdout: '',
      stderr: `${file.name}: Source file is empty. Write code before running.`,
      durationMs,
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

  if (file.languageId === 'html') {
    const durationMs = Math.round(performance.now() - startedAt);
    return {
      isMock: true,
      status: 'success',
      stdout: 'Rendered local HTML5 preview in sandboxed iframe.',
      stderr: '',
      durationMs,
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
        isMock: true,
        status: 'error',
        stdout: '',
        stderr: problems.map((p) => `${p.fileName}:${p.line}:${p.column}: ${p.message}`).join('\n'),
        durationMs,
        compilerVersion: file.compilerVersion,
        problems,
      };
    }
    return {
      isMock: true,
      status: 'success',
      stdout: 'CSS syntax check passed (local preview mode).',
      stderr: '',
      durationMs,
      compilerVersion: file.compilerVersion,
      problems: [],
      previewHtml: `<!doctype html><html><head><style>${file.content}</style></head><body style="padding:16px;font-family:system-ui,sans-serif;"><div class="workspace-card">CSS Preview Target (.workspace-card)</div></body></html>`,
    };
  }

  if (file.languageId === 'javascript' && file.compilerVersion.startsWith('Browser JS')) {
    const jsResult = executeLocalJavascript(file);
    const durationMs = Math.round(performance.now() - startedAt);
    return {
      isMock: true,
      status: jsResult.stderr ? 'error' : 'success',
      stdout: jsResult.stdout,
      stderr: jsResult.stderr,
      durationMs,
      compilerVersion: file.compilerVersion,
      problems: jsResult.problems,
    };
  }

  const problems = checkBalancedDelimiters(file);
  const durationMs = Math.round(performance.now() - startedAt);

  if (problems.length > 0) {
    return {
      isMock: true,
      status: 'error',
      stdout: '',
      stderr: problems.map((p) => `${p.fileName}:${p.line}:${p.column}: ${p.message}`).join('\n'),
      durationMs,
      compilerVersion: file.compilerVersion,
      problems,
    };
  }

  return {
    isMock: true,
    status: 'success',
    stdout: extractMockPrintedOutput(file, stdin),
    stderr: '',
    durationMs,
    compilerVersion: file.compilerVersion,
    problems: [],
  };
}

export const compilerService = {
  async execute(file: WorkspaceFile, stdin: string): Promise<CompilerRunResult> {
    if (isApiConfigured()) {
      return apiRequest<CompilerRunResult>(API_ENDPOINTS.compiler.execute, {
        method: 'POST',
        body: JSON.stringify({
          languageId: file.languageId,
          compilerVersion: file.compilerVersion,
          fileName: file.name,
          code: file.content,
          stdin,
        } satisfies CompilerExecutePayload),
      });
    }

    return runMockCompilerAdapter(file, stdin);
  },
};
