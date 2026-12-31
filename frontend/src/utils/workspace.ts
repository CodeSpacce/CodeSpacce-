import type {
  EditorSettings,
  LanguageId,
  WorkspaceFile,
  WorkspacePreferences,
} from '../types/workspace';
import { getLanguageById } from './languages';
import { clampPanelSize, PANEL_SIZE_BOUNDS } from './panelResize';

export const WORKSPACE_PREFS_STORAGE_KEY = 'codespacce-workspace-prefs';
export const WORKSPACE_FILES_STORAGE_KEY = 'codespacce-workspace-files';

export const MIN_EDITOR_FONT_SIZE = 10;
export const MAX_EDITOR_FONT_SIZE = 28;
export const DEFAULT_EDITOR_FONT_SIZE = 14;

export function clampEditorFontSize(fontSize: number): number {
  if (!Number.isFinite(fontSize)) return DEFAULT_EDITOR_FONT_SIZE;
  return Math.max(MIN_EDITOR_FONT_SIZE, Math.min(MAX_EDITOR_FONT_SIZE, Math.round(fontSize)));
}

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  fontSize: DEFAULT_EDITOR_FONT_SIZE,
  tabSize: 4,
  wordWrap: false,
  lineNumbers: true,
  minimap: false,
  autoIndent: 'advanced',
  bracketPairColorization: true,
  theme: 'auto',
  eol: 'CRLF',
};

export const DEFAULT_WORKSPACE_PREFERENCES: WorkspacePreferences = {
  explorerWidth: PANEL_SIZE_BOUNDS.explorer.defaultSize,
  compilerWidth: PANEL_SIZE_BOUNDS.compiler.defaultSize,
  terminalHeight: PANEL_SIZE_BOUNDS.terminal.defaultSize,
  isExplorerCollapsed: false,
  isCompilerCollapsed: false,
  isTerminalCollapsed: false,
  isEditorExpanded: false,
  isSplitView: false,
  isRailCollapsed: true,
  editorSettings: DEFAULT_EDITOR_SETTINGS,
};

export function createInitialWorkspaceFiles(): WorkspaceFile[] {
  const cpp = getLanguageById('cpp');
  const now = Date.now();
  return [
    {
      id: 'file-cpp-main',
      name: cpp.defaultFileName,
      languageId: 'cpp',
      content: cpp.starterCode,
      savedContent: cpp.starterCode,
      compilerVersion: cpp.defaultCompiler,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function loadWorkspacePreferences(): WorkspacePreferences {
  if (typeof window === 'undefined') return DEFAULT_WORKSPACE_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(WORKSPACE_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_WORKSPACE_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<WorkspacePreferences>;
    return {
      ...DEFAULT_WORKSPACE_PREFERENCES,
      ...parsed,
      explorerWidth: clampPanelSize(
        'explorer',
        parsed.explorerWidth ?? DEFAULT_WORKSPACE_PREFERENCES.explorerWidth
      ),
      compilerWidth: clampPanelSize(
        'compiler',
        parsed.compilerWidth ?? DEFAULT_WORKSPACE_PREFERENCES.compilerWidth
      ),
      terminalHeight: clampPanelSize(
        'terminal',
        parsed.terminalHeight ?? DEFAULT_WORKSPACE_PREFERENCES.terminalHeight
      ),
      editorSettings: {
        ...DEFAULT_EDITOR_SETTINGS,
        ...(parsed.editorSettings ?? {}),
        fontSize: clampEditorFontSize(
          parsed.editorSettings?.fontSize ?? DEFAULT_EDITOR_FONT_SIZE
        ),
      },
    };
  } catch {
    return DEFAULT_WORKSPACE_PREFERENCES;
  }
}

export function saveWorkspacePreferences(prefs: WorkspacePreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORKSPACE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadWorkspaceFiles(): WorkspaceFile[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(WORKSPACE_FILES_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed as WorkspaceFile[];
  } catch {
    return null;
  }
}

export function saveWorkspaceFiles(files: WorkspaceFile[]): { ok: boolean; error?: string } {
  if (typeof window === 'undefined') return { ok: true };
  try {
    window.localStorage.setItem(WORKSPACE_FILES_STORAGE_KEY, JSON.stringify(files));
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : 'Unable to persist files in browser storage (quota exceeded).',
    };
  }
}

export function formatCodeBasic(content: string, languageId: LanguageId, tabSize: number): string {
  const indentUnit = ' '.repeat(tabSize);
  const lines = content.replace(/\r\n/g, '\n').split('\n');

  if (languageId === 'python') {
    return lines.map((line) => line.replace(/\s+$/g, '')).join('\n');
  }

  let depth = 0;
  const formatted: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      formatted.push('');
      continue;
    }

    const startsWithClosing =
      trimmed.startsWith('}') || trimmed.startsWith(']') || trimmed.startsWith('</');
    if (startsWithClosing && depth > 0) {
      depth -= 1;
    }

    formatted.push(`${indentUnit.repeat(depth)}${trimmed}`);

    const openBraces = (trimmed.match(/\{/g) ?? []).length;
    const closeBraces = (trimmed.match(/\}/g) ?? []).length;
    const net = openBraces - closeBraces;

    if (startsWithClosing) {
      depth = Math.max(0, depth + net + 1);
    } else {
      depth = Math.max(0, depth + net);
    }
  }

  return formatted.join('\n').replace(/\n{3,}/g, '\n\n');
}

function normalizeFolderScope(folderId: string | number | null | undefined): string | null {
  if (folderId === null || folderId === undefined || folderId === '') {
    return null;
  }
  return String(folderId);
}

export function createUniqueFileName(
  desiredName: string,
  languageId: LanguageId,
  existingFiles: ReadonlyArray<WorkspaceFile>,
  folderId?: string | number | null
): string {
  const lang = getLanguageById(languageId);
  const trimmed = desiredName.trim() || lang.defaultFileName;
  const hasExtension = /\.[a-z0-9]+$/i.test(trimmed);
  const candidateBase = hasExtension ? trimmed : `${trimmed}${lang.extension}`;

  const scopedFiles =
    folderId === undefined
      ? existingFiles
      : existingFiles.filter(
          (f) => normalizeFolderScope(f.folderId) === normalizeFolderScope(folderId)
        );

  const existingNames = new Set(scopedFiles.map((f) => f.name.toLowerCase()));
  if (!existingNames.has(candidateBase.toLowerCase())) {
    return candidateBase;
  }

  const dotIdx = candidateBase.lastIndexOf('.');
  const stem = dotIdx === -1 ? candidateBase : candidateBase.slice(0, dotIdx);
  const ext = dotIdx === -1 ? '' : candidateBase.slice(dotIdx);

  let counter = 2;
  while (existingNames.has(`${stem}_${counter}${ext}`.toLowerCase())) {
    counter += 1;
  }
  return `${stem}_${counter}${ext}`;
}
