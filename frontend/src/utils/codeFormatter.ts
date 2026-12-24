import type { LanguageId } from '../types/workspace';

export type FormatOutcome =
  | {
      status: 'formatted';
      content: string;
      changed: boolean;
      message: string;
    }
  | {
      status: 'unsupported';
      message: string;
    };

function formatBraceLanguage(content: string, tabSize: number): string {
  const indentUnit = ' '.repeat(tabSize);
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let depth = 0;
  const formatted: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      formatted.push('');
      continue;
    }

    const startsWithClosing =
      trimmed.startsWith('}') || trimmed.startsWith(']') || trimmed.startsWith(')');
    if (startsWithClosing && depth > 0) {
      depth -= 1;
    }

    formatted.push(`${indentUnit.repeat(depth)}${trimmed}`);

    // Strip quoted literals and single-line comments when counting brace depth
    const stripped = trimmed
      .replace(/\/\/.*$/, '')
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '');
    const openBraces = (stripped.match(/\{/g) ?? []).length;
    const closeBraces = (stripped.match(/\}/g) ?? []).length;
    const net = openBraces - closeBraces;

    if (startsWithClosing) {
      depth = Math.max(0, depth + net + (trimmed.startsWith('}') ? 1 : 0));
    } else {
      depth = Math.max(0, depth + net);
    }
  }

  return formatted.join('\n').replace(/\n{3,}/g, '\n\n');
}

function formatPythonBasic(content: string, tabSize: number): string {
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n').map((line) => {
    const withoutTrailing = line.replace(/\s+$/g, '');
    // Convert leading tabs safely without touching semantic nesting structure
    const match = withoutTrailing.match(/^(\t+)(.*)$/);
    if (!match) return withoutTrailing;
    return `${' '.repeat(match[1].length * tabSize)}${match[2]}`;
  });
  return lines.join('\n').replace(/\n{4,}/g, '\n\n\n');
}

/**
 * Formats non-worker languages (C, C++, Java, Python) deterministically on the frontend.
 * JS, HTML, and CSS are formatted directly by Monaco's built-in language workers.
 */
export function formatWithLocalFormatter(
  content: string,
  languageId: LanguageId,
  tabSize: number
): FormatOutcome {
  if (
    languageId === 'c' ||
    languageId === 'cpp' ||
    languageId === 'java' ||
    languageId === 'php' ||
    languageId === 'go'
  ) {
    const next = formatBraceLanguage(content, tabSize);
    return {
      status: 'formatted',
      content: next,
      changed: next !== content.replace(/\r\n/g, '\n'),
      message: `Formatted with basic local indentation (${languageId.toUpperCase()}; full AST formatter requires backend tooling).`,
    };
  }

  if (languageId === 'python') {
    const next = formatPythonBasic(content, tabSize);
    return {
      status: 'formatted',
      content: next,
      changed: next !== content.replace(/\r\n/g, '\n'),
      message: 'Normalized Python trailing whitespace and tab indentation (full PEP 8 / Black formatting requires backend tooling).',
    };
  }

  return {
    status: 'unsupported',
    message: `No fallback formatter available for ${languageId}.`,
  };
}
