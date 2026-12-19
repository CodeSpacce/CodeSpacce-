import type { ProblemSeverity } from '../types/workspace';

export interface HtmlValidationIssue {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
  severity: ProblemSeverity;
  message: string;
  code: string;
}

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

interface OpenTagFrame {
  tagName: string;
  line: number;
  column: number;
  endColumn: number;
}

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToPosition(lineStarts: number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lineStarts[mid] <= offset) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const lineIndex = Math.max(0, low - 1);
  return {
    line: lineIndex + 1,
    column: offset - lineStarts[lineIndex] + 1,
  };
}

/**
 * Lightweight frontend HTML structural validator.
 * Checks comments, quoted attributes, duplicate attributes, stray/mismatched closing tags,
 * void closing tags, and unclosed tags while ignoring JS/CSS inside <script>/<style>.
 */
export function validateHtmlDocument(source: string): HtmlValidationIssue[] {
  if (!source.trim()) return [];

  const issues: HtmlValidationIssue[] = [];
  const lineStarts = buildLineStarts(source);
  const stack: OpenTagFrame[] = [];
  const len = source.length;
  let i = 0;

  while (i < len) {
    const ltIndex = source.indexOf('<', i);
    if (ltIndex === -1) break;

    // 1. HTML comment: <!-- ... -->
    if (source.startsWith('<!--', ltIndex)) {
      const commentEnd = source.indexOf('-->', ltIndex + 4);
      if (commentEnd === -1) {
        const pos = offsetToPosition(lineStarts, ltIndex);
        issues.push({
          startLineNumber: pos.line,
          startColumn: pos.column,
          endLineNumber: pos.line,
          endColumn: pos.column + 4,
          severity: 'error',
          message: 'Unclosed HTML comment ("<!--" without matching "-->").',
          code: 'html-unclosed-comment',
        });
        break;
      }
      i = commentEnd + 3;
      continue;
    }

    // 2. Doctype / processing instruction: <!...> or <?...>
    if (source.startsWith('<!', ltIndex) || source.startsWith('<?', ltIndex)) {
      const closeIdx = source.indexOf('>', ltIndex + 2);
      if (closeIdx === -1) {
        const pos = offsetToPosition(lineStarts, ltIndex);
        issues.push({
          startLineNumber: pos.line,
          startColumn: pos.column,
          endLineNumber: pos.line,
          endColumn: pos.column + 2,
          severity: 'error',
          message: 'Unclosed HTML declaration.',
          code: 'html-unclosed-declaration',
        });
        break;
      }
      i = closeIdx + 1;
      continue;
    }

    // 3. Scan tag body respecting attribute quotes
    let cursor = ltIndex + 1;
    let inQuote: '"' | "'" | null = null;
    let quoteStartOffset = -1;
    let tagCloseOffset = -1;

    while (cursor < len) {
      const ch = source[cursor];
      if (inQuote) {
        if (ch === inQuote) {
          inQuote = null;
        }
      } else {
        if (ch === '"' || ch === "'") {
          inQuote = ch;
          quoteStartOffset = cursor;
        } else if (ch === '>') {
          tagCloseOffset = cursor;
          break;
        } else if (ch === '<') {
          // Encountered a new '<' before closing current tag
          break;
        }
      }
      cursor += 1;
    }

    if (inQuote !== null && quoteStartOffset !== -1) {
      const qPos = offsetToPosition(lineStarts, quoteStartOffset);
      issues.push({
        startLineNumber: qPos.line,
        startColumn: qPos.column,
        endLineNumber: qPos.line,
        endColumn: qPos.column + 1,
        severity: 'error',
        message: `Unclosed quoted attribute value (missing ${inQuote}).`,
        code: 'html-unclosed-attribute',
      });
      i = quoteStartOffset + 1;
      continue;
    }

    if (tagCloseOffset === -1) {
      const pos = offsetToPosition(lineStarts, ltIndex);
      issues.push({
        startLineNumber: pos.line,
        startColumn: pos.column,
        endLineNumber: pos.line,
        endColumn: pos.column + 1,
        severity: 'error',
        message: 'Unclosed HTML tag ("<" missing closing ">").',
        code: 'html-unclosed-bracket',
      });
      i = ltIndex + 1;
      continue;
    }

    const rawInside = source.slice(ltIndex + 1, tagCloseOffset);
    const trimmed = rawInside.trim();
    const startPos = offsetToPosition(lineStarts, ltIndex);

    if (!trimmed) {
      issues.push({
        startLineNumber: startPos.line,
        startColumn: startPos.column,
        endLineNumber: startPos.line,
        endColumn: startPos.column + 2,
        severity: 'error',
        message: 'Empty HTML tag "<>" is not valid.',
        code: 'html-empty-tag',
      });
      i = tagCloseOffset + 1;
      continue;
    }

    const isClosing = trimmed.startsWith('/');
    const nameMatch = isClosing
      ? /^\/\s*([A-Za-z][A-Za-z0-9:-]*)\s*$/.exec(trimmed)
      : /^([A-Za-z][A-Za-z0-9:-]*)/.exec(trimmed);

    if (!nameMatch) {
      issues.push({
        startLineNumber: startPos.line,
        startColumn: startPos.column,
        endLineNumber: startPos.line,
        endColumn: startPos.column + Math.min(rawInside.length + 2, 16),
        severity: 'error',
        message: isClosing
          ? `Malformed closing tag "</${trimmed.slice(1).trim()}>".`
          : `Malformed HTML tag "<${trimmed.split(/\s/)[0]}>".`,
        code: 'html-malformed-tag',
      });
      i = tagCloseOffset + 1;
      continue;
    }

    const tagName = nameMatch[1].toLowerCase();

    if (isClosing) {
      if (VOID_HTML_TAGS.has(tagName)) {
        issues.push({
          startLineNumber: startPos.line,
          startColumn: startPos.column,
          endLineNumber: startPos.line,
          endColumn: startPos.column + tagName.length + 3,
          severity: 'warning',
          message: `Void element "<${tagName}>" should not have a closing tag "</${tagName}>".`,
          code: 'html-void-closing-tag',
        });
        i = tagCloseOffset + 1;
        continue;
      }

      // Match against open stack
      let matchIdx = -1;
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s].tagName === tagName) {
          matchIdx = s;
          break;
        }
      }

      if (matchIdx === -1) {
        issues.push({
          startLineNumber: startPos.line,
          startColumn: startPos.column,
          endLineNumber: startPos.line,
          endColumn: startPos.column + tagName.length + 3,
          severity: 'error',
          message: `Stray closing tag "</${tagName}>" has no matching opening tag.`,
          code: 'html-stray-closing-tag',
        });
      } else {
        // Any intermediate unclosed tags were omitted before closing outer tag
        for (let u = stack.length - 1; u > matchIdx; u -= 1) {
          const unclosed = stack.pop()!;
          issues.push({
            startLineNumber: unclosed.line,
            startColumn: unclosed.column,
            endLineNumber: unclosed.line,
            endColumn: unclosed.endColumn,
            severity: 'error',
            message: `Element "<${unclosed.tagName}>" is not closed before "</${tagName}>".`,
            code: 'html-mismatched-tag',
          });
        }
        stack.pop();
      }

      i = tagCloseOffset + 1;
      continue;
    }

    // Opening tag: check duplicate attributes
    const selfClosing = trimmed.endsWith('/');
    const attrSource = rawInside.slice(nameMatch[1].length, selfClosing ? rawInside.lastIndexOf('/') : undefined);
    const seenAttrs = new Set<string>();
    const attrRegex = /\s+([A-Za-z_:][A-Za-z0-9_.:-]*)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(attrSource)) !== null) {
      const attrName = attrMatch[1].toLowerCase();
      if (seenAttrs.has(attrName)) {
        const attrOffset =
          ltIndex + 1 + nameMatch[1].length + attrMatch.index + attrMatch[0].indexOf(attrMatch[1]);
        const attrPos = offsetToPosition(lineStarts, attrOffset);
        issues.push({
          startLineNumber: attrPos.line,
          startColumn: attrPos.column,
          endLineNumber: attrPos.line,
          endColumn: attrPos.column + attrMatch[1].length,
          severity: 'warning',
          message: `Duplicate attribute "${attrName}" on "<${tagName}>".`,
          code: 'html-duplicate-attribute',
        });
      } else {
        seenAttrs.add(attrName);
      }
    }

    if (!selfClosing && !VOID_HTML_TAGS.has(tagName)) {
      // Skip raw text content of <script> and <style> until matching closing tag
      if (tagName === 'script' || tagName === 'style') {
        const closeTagRegex = new RegExp(`<\\/${tagName}\\s*>`, 'i');
        const rest = source.slice(tagCloseOffset + 1);
        const rawEnd = closeTagRegex.exec(rest);
        if (!rawEnd) {
          issues.push({
            startLineNumber: startPos.line,
            startColumn: startPos.column,
            endLineNumber: startPos.line,
            endColumn: startPos.column + tagName.length + 2,
            severity: 'error',
            message: `Unclosed "<${tagName}>" element.`,
            code: 'html-unclosed-tag',
          });
          break;
        }
        i = tagCloseOffset + 1 + rawEnd.index + rawEnd[0].length;
        continue;
      }

      stack.push({
        tagName,
        line: startPos.line,
        column: startPos.column,
        endColumn: startPos.column + tagName.length + 2,
      });
    }

    i = tagCloseOffset + 1;
  }

  while (stack.length > 0) {
    const unclosed = stack.pop()!;
    issues.push({
      startLineNumber: unclosed.line,
      startColumn: unclosed.column,
      endLineNumber: unclosed.line,
      endColumn: unclosed.endColumn,
      severity: 'error',
      message: `Unclosed HTML tag "<${unclosed.tagName}>".`,
      code: 'html-unclosed-tag',
    });
  }

  return issues;
}
