import type { DebugSessionResult, LanguageId, WorkspaceFile } from '../types/workspace';

export const MAX_BREAKPOINTS = 20;
export const MIN_BREAKPOINT_LINE = 1;
export const MAX_BREAKPOINT_LINE = 50_000;
export const DEFAULT_DEBUG_MAX_EVENTS = 50;
export const MAX_DEBUG_EVENTS = 200;
export const MAX_DEBUG_SOURCE_BYTES = 1_048_576;
export const MAX_DEBUG_STDIN_BYTES = 1_048_576;

const utf8Encoder = new TextEncoder();

export function isDebugSupportedLanguage(languageId: LanguageId | null | undefined): boolean {
  return languageId === 'python';
}

export function getSourceLineCount(content: string): number {
  if (!content) return 1;
  return content.split(/\r\n|\r|\n/).length;
}

export function validateBreakpointLine(
  rawLine: number,
  maxLine?: number
): { valid: boolean; line?: number; error?: string } {
  if (!Number.isInteger(rawLine) || rawLine < MIN_BREAKPOINT_LINE || rawLine > MAX_BREAKPOINT_LINE) {
    return {
      valid: false,
      error: `Breakpoint line must be an integer between ${MIN_BREAKPOINT_LINE} and ${MAX_BREAKPOINT_LINE}.`,
    };
  }

  if (typeof maxLine === 'number' && maxLine >= 1 && rawLine > maxLine) {
    return {
      valid: false,
      error: `Breakpoint line ${rawLine} exceeds the current file length (${maxLine} lines).`,
    };
  }

  return { valid: true, line: rawLine };
}

export function toggleBreakpointLine(
  existing: readonly number[],
  rawLine: number,
  maxLine?: number
): { breakpoints: number[]; added: boolean; error?: string } {
  const checked = validateBreakpointLine(rawLine, maxLine);
  const current = Array.from(new Set(existing)).sort((a, b) => a - b);

  if (!checked.valid || checked.line === undefined) {
    return {
      breakpoints: current,
      added: false,
      error: checked.error,
    };
  }

  if (current.includes(checked.line)) {
    return {
      breakpoints: current.filter((ln) => ln !== checked.line),
      added: false,
    };
  }

  if (current.length >= MAX_BREAKPOINTS) {
    return {
      breakpoints: current,
      added: false,
      error: `Maximum of ${MAX_BREAKPOINTS} breakpoints reached for this file.`,
    };
  }

  return {
    breakpoints: [...current, checked.line].sort((a, b) => a - b),
    added: true,
  };
}

export function normalizeBreakpointsForContent(
  lines: readonly number[],
  content: string
): { breakpoints: number[]; removedLines: number[]; truncatedOverflow: boolean } {
  const maxAllowed = Math.min(getSourceLineCount(content), MAX_BREAKPOINT_LINE);
  const validSet = new Set<number>();
  const removedLines: number[] = [];

  for (const raw of lines) {
    if (Number.isInteger(raw) && raw >= MIN_BREAKPOINT_LINE && raw <= maxAllowed) {
      validSet.add(raw);
    } else {
      removedLines.push(raw);
    }
  }

  const sorted = Array.from(validSet).sort((a, b) => a - b);
  return {
    breakpoints: sorted.slice(0, MAX_BREAKPOINTS),
    removedLines: Array.from(new Set(removedLines)).sort((a, b) => a - b),
    truncatedOverflow: sorted.length > MAX_BREAKPOINTS,
  };
}

export function validateDebugSessionInput(
  file: Pick<WorkspaceFile, 'name' | 'languageId' | 'content'>,
  breakpoints: readonly number[],
  stdin: string,
  maxEvents = DEFAULT_DEBUG_MAX_EVENTS
): { valid: true; normalizedBreakpoints: number[]; maxEvents: number } | { valid: false; reason: 'unsupported_language' | 'validation_error'; message: string } {
  if (!isDebugSupportedLanguage(file.languageId)) {
    return {
      valid: false,
      reason: 'unsupported_language',
      message: `Debugging is currently supported for Python files only (${file.name} uses ${file.languageId}).`,
    };
  }

  if (!file.content.trim()) {
    return {
      valid: false,
      reason: 'validation_error',
      message: `${file.name}: Source code cannot be empty or whitespace only.`,
    };
  }

  if (utf8Encoder.encode(file.content).length > MAX_DEBUG_SOURCE_BYTES) {
    return {
      valid: false,
      reason: 'validation_error',
      message: `Source code exceeds the ${MAX_DEBUG_SOURCE_BYTES} byte debug limit.`,
    };
  }

  if (utf8Encoder.encode(stdin).length > MAX_DEBUG_STDIN_BYTES) {
    return {
      valid: false,
      reason: 'validation_error',
      message: `Standard input exceeds the ${MAX_DEBUG_STDIN_BYTES} byte limit.`,
    };
  }

  if (!Number.isInteger(maxEvents) || maxEvents < 1 || maxEvents > MAX_DEBUG_EVENTS) {
    return {
      valid: false,
      reason: 'validation_error',
      message: `max_events must be an integer between 1 and ${MAX_DEBUG_EVENTS}.`,
    };
  }

  const maxLine = Math.min(getSourceLineCount(file.content), MAX_BREAKPOINT_LINE);
  const validBreakpoints: number[] = [];
  for (const ln of breakpoints) {
    const check = validateBreakpointLine(ln, maxLine);
    if (!check.valid || check.line === undefined) {
      return {
        valid: false,
        reason: 'validation_error',
        message: check.error ?? `Invalid breakpoint line: ${ln}.`,
      };
    }
    validBreakpoints.push(check.line);
  }

  const uniqueSorted = Array.from(new Set(validBreakpoints)).sort((a, b) => a - b);
  if (uniqueSorted.length > MAX_BREAKPOINTS) {
    return {
      valid: false,
      reason: 'validation_error',
      message: `At most ${MAX_BREAKPOINTS} breakpoints can be sent in a debug session.`,
    };
  }

  return {
    valid: true,
    normalizedBreakpoints: uniqueSorted,
    maxEvents,
  };
}

export interface MonacoDebugDecorationSpec {
  lineNumber: number;
  kind: 'breakpoint' | 'active-line';
  glyphMarginClassName: string;
  className?: string;
  hoverMessage: string;
}

export function buildMonacoDebugDecorations(
  enabled: boolean,
  breakpoints: readonly number[],
  activeDebugLine: number | null,
  totalLines?: number
): MonacoDebugDecorationSpec[] {
  if (!enabled) {
    return [];
  }

  const maxLine =
    typeof totalLines === 'number' && totalLines >= 1
      ? Math.min(totalLines, MAX_BREAKPOINT_LINE)
      : MAX_BREAKPOINT_LINE;

  const specs: MonacoDebugDecorationSpec[] = [];
  const uniqueSorted = Array.from(new Set(breakpoints))
    .filter((ln) => Number.isInteger(ln) && ln >= 1 && ln <= maxLine)
    .sort((a, b) => a - b)
    .slice(0, MAX_BREAKPOINTS);

  for (const ln of uniqueSorted) {
    specs.push({
      lineNumber: ln,
      kind: 'breakpoint',
      glyphMarginClassName: 'cs-debug-breakpoint-glyph',
      hoverMessage: `Python breakpoint at line ${ln} (click to remove)`,
    });
  }

  if (
    typeof activeDebugLine === 'number' &&
    Number.isInteger(activeDebugLine) &&
    activeDebugLine >= 1 &&
    activeDebugLine <= maxLine
  ) {
    specs.push({
      lineNumber: activeDebugLine,
      kind: 'active-line',
      glyphMarginClassName: 'cs-debug-active-glyph',
      className: 'cs-debug-active-line',
      hoverMessage: `Inspected debug trace line ${activeDebugLine}`,
    });
  }

  return specs;
}

export function setFileDebugResult(
  prev: Record<string, DebugSessionResult>,
  fileId: string,
  result: DebugSessionResult
): Record<string, DebugSessionResult> {
  return {
    ...prev,
    [fileId]: result,
  };
}

export function clearFileDebugResult(
  prev: Record<string, DebugSessionResult>,
  fileId: string
): Record<string, DebugSessionResult> {
  if (!(fileId in prev)) return prev;
  const next = { ...prev };
  delete next[fileId];
  return next;
}

export function pruneDebugMapByFileIds<T>(
  prev: Record<string, T>,
  validFileIds: ReadonlySet<string>
): Record<string, T> {
  let changed = false;
  const next: Record<string, T> = {};
  for (const [id, value] of Object.entries(prev)) {
    if (validFileIds.has(id)) {
      next[id] = value;
    } else {
      changed = true;
    }
  }
  return changed ? next : prev;
}
