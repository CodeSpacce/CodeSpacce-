import type { LanguageId } from '../types/workspace';

export type FormatterCapability =
  | 'monaco-worker'
  | 'client-structural'
  | 'whitespace-only'
  | 'unsupported';

export type FormatOutcome =
  | {
      status: 'formatted';
      capability: 'client-structural';
      content: string;
      changed: boolean;
      requiresBackendFormatter: true;
      missingTool: string;
      message: string;
    }
  | {
      status: 'partial';
      capability: 'whitespace-only';
      content: string;
      changed: boolean;
      requiresBackendFormatter: true;
      missingTool: string;
      message: string;
    }
  | {
      status: 'unsupported';
      capability: 'unsupported';
      requiresBackendFormatter: boolean;
      message: string;
    };

export const MONACO_WORKER_FORMAT_LANGUAGES: ReadonlySet<LanguageId> = new Set([
  'html',
  'css',
  'javascript',
]);

export const CLIENT_STRUCTURAL_FORMAT_LANGUAGES: ReadonlyArray<
  Extract<LanguageId, 'c' | 'cpp' | 'java' | 'go' | 'php' | 'ruby'>
> = ['c', 'cpp', 'java', 'go', 'php', 'ruby'];

const BACKEND_FORMATTER_NAMES: Record<
  Extract<LanguageId, 'c' | 'cpp' | 'python' | 'java' | 'php' | 'ruby' | 'go'>,
  string
> = {
  c: 'clang-format',
  cpp: 'clang-format',
  java: 'google-java-format',
  go: 'gofmt',
  php: 'php-cs-fixer',
  ruby: 'RuboCop',
  python: 'Black / Ruff',
};

function stripStringsAndComments(
  line: string,
  inBlockComment: boolean,
  allowHashComments: boolean
): {
  stripped: string;
  nextInBlockComment: boolean;
} {
  let result = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let blockComment = inBlockComment;

  while (i < line.length) {
    const ch = line[i];
    const next = line[i + 1];

    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if (inSingle) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i += 1;
      continue;
    }

    if (inDouble) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i += 1;
      continue;
    }

    if (inBacktick) {
      if (ch === '`') inBacktick = false;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      break;
    }

    if (allowHashComments && ch === '#') {
      break;
    }

    if (ch === '/' && next === '*') {
      blockComment = true;
      i += 2;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      i += 1;
      continue;
    }

    if (ch === '`') {
      inBacktick = true;
      i += 1;
      continue;
    }

    result += ch;
    i += 1;
  }

  return { stripped: result, nextInBlockComment: blockComment };
}

function formatBraceLanguage(
  content: string,
  tabSize: number,
  languageId: Extract<LanguageId, 'c' | 'cpp' | 'java' | 'go' | 'php'>
): string {
  const indentUnit = ' '.repeat(Math.max(1, tabSize));
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let depth = 0;
  let inBlockComment = false;
  const formatted: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      formatted.push('');
      continue;
    }

    // Keep PHP tags cleanly at depth 0
    if (languageId === 'php' && (/^<\?php\b/i.test(trimmed) || trimmed === '?>')) {
      formatted.push(trimmed);
      inBlockComment = false;
      continue;
    }

    // Keep C/C++ preprocessor directives flush-left
    if ((languageId === 'c' || languageId === 'cpp') && trimmed.startsWith('#') && !inBlockComment) {
      formatted.push(trimmed);
      continue;
    }

    const { stripped, nextInBlockComment } = stripStringsAndComments(
      trimmed,
      inBlockComment,
      languageId === 'php'
    );

    if (inBlockComment && !stripped.trim()) {
      const commentPad = indentUnit.repeat(depth);
      const commentText = trimmed.startsWith('*') ? ` ${trimmed}` : trimmed;
      formatted.push(`${commentPad}${commentText}`.replace(/\s+$/g, ''));
      inBlockComment = nextInBlockComment;
      continue;
    }

    const startsWithClosing =
      trimmed.startsWith('}') || trimmed.startsWith(']') || trimmed.startsWith(')');
    if (startsWithClosing && depth > 0) {
      depth -= 1;
    }

    const isSwitchLabel = /^(?:case\b.*|default)\s*:/.test(stripped.trim());
    const effectiveDepth = isSwitchLabel && depth > 0 ? depth - 1 : depth;

    formatted.push(`${indentUnit.repeat(effectiveDepth)}${trimmed}`);

    const openBraces = (stripped.match(/\{/g) ?? []).length;
    const closeBraces = (stripped.match(/\}/g) ?? []).length;
    const net = openBraces - closeBraces;

    if (startsWithClosing) {
      depth = Math.max(0, depth + net + (trimmed.startsWith('}') ? 1 : 0));
    } else {
      depth = Math.max(0, depth + net);
    }
    inBlockComment = nextInBlockComment;
  }

  return formatted.join('\n').replace(/\n{3,}/g, '\n\n');
}

function formatRubyBasic(content: string, tabSize: number): string {
  const indentUnit = ' '.repeat(Math.max(1, tabSize));
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  let depth = 0;
  const formatted: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      formatted.push('');
      continue;
    }

    const { stripped } = stripStringsAndComments(trimmed, false, true);
    const code = stripped.trim();

    const dedentsBeforeLine =
      /^(?:end|else|elsif|when|rescue|ensure)\b/.test(code) || code.startsWith('}');
    if (dedentsBeforeLine && depth > 0) {
      depth -= 1;
    }

    formatted.push(`${indentUnit.repeat(depth)}${trimmed}`);

    const isBlockKeywordOpener =
      /^(?:def|class|module|if|unless|while|until|for|begin|case)\b/.test(code) &&
      !/\bend\s*$/.test(code);
    const hasDoOpener = /\bdo(?:\s*\|[^|]*\|)?\s*$/.test(code) && !/\bend\s*$/.test(code);
    const reindentsBranch = /^(?:else|elsif|when|rescue|ensure)\b/.test(code);
    const openBraces = (code.match(/\{/g) ?? []).length;
    const closeBraces = (code.match(/\}/g) ?? []).length;

    let nextDepth = depth;
    if (reindentsBranch || isBlockKeywordOpener || hasDoOpener) {
      nextDepth += 1;
    }
    nextDepth += openBraces - closeBraces;
    if (dedentsBeforeLine && code.startsWith('}') && openBraces < closeBraces) {
      nextDepth += 1;
    }
    depth = Math.max(0, nextDepth);
  }

  return formatted.join('\n').replace(/\n{3,}/g, '\n\n');
}

function cleanupPythonWhitespaceOnly(content: string, tabSize: number): string {
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n').map((line) => {
    const withoutTrailing = line.replace(/\s+$/g, '');
    const match = withoutTrailing.match(/^(\t+)(.*)$/);
    if (!match) return withoutTrailing;
    return `${' '.repeat(match[1].length * tabSize)}${match[2]}`;
  });
  return lines.join('\n').replace(/\n{4,}/g, '\n\n\n');
}

/**
 * Formats languages where Monaco does not include a built-in language-service formatter.
 * - HTML, CSS, and JavaScript use Monaco's built-in workers (`MONACO_WORKER_FORMAT_LANGUAGES`).
 * - C, C++, Java, Go, PHP, and Ruby apply deterministic client structural indentation while
 *   reporting the missing backend AST formatter binary (`clang-format`, `gofmt`, etc.).
 * - Python returns explicit `status: 'partial'` (`whitespace-only`) instead of pretending
 *   whitespace normalization is full PEP 8 / Black formatting.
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
    languageId === 'go' ||
    languageId === 'php'
  ) {
    const next = formatBraceLanguage(content, tabSize, languageId);
    const missingTool = BACKEND_FORMATTER_NAMES[languageId];
    return {
      status: 'formatted',
      capability: 'client-structural',
      content: next,
      changed: next !== content.replace(/\r\n/g, '\n'),
      requiresBackendFormatter: true,
      missingTool,
      message: `Applied client indentation (${languageId.toUpperCase()}). Full AST formatting (${missingTool}) requires a backend formatter service.`,
    };
  }

  if (languageId === 'ruby') {
    const next = formatRubyBasic(content, tabSize);
    const missingTool = BACKEND_FORMATTER_NAMES.ruby;
    return {
      status: 'formatted',
      capability: 'client-structural',
      content: next,
      changed: next !== content.replace(/\r\n/g, '\n'),
      requiresBackendFormatter: true,
      missingTool,
      message: `Applied client Ruby block indentation. Full AST formatting (${missingTool}) requires a backend formatter service.`,
    };
  }

  if (languageId === 'python') {
    const next = cleanupPythonWhitespaceOnly(content, tabSize);
    const missingTool = BACKEND_FORMATTER_NAMES.python;
    return {
      status: 'partial',
      capability: 'whitespace-only',
      content: next,
      changed: next !== content.replace(/\r\n/g, '\n'),
      requiresBackendFormatter: true,
      missingTool,
      message: `Cleaned trailing spaces and leading tabs only — Python structural formatting (${missingTool}) requires a backend formatter service.`,
    };
  }

  return {
    status: 'unsupported',
    capability: 'unsupported',
    requiresBackendFormatter: false,
    message: MONACO_WORKER_FORMAT_LANGUAGES.has(languageId)
      ? `${languageId.toUpperCase()} uses Monaco's built-in language service formatter.`
      : `No formatter available for ${languageId}.`,
  };
}
