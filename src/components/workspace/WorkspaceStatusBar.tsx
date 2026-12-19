import { FileCode2, GitBranch } from 'lucide-react';
import type { EditorSettings, SaveStatus, WorkspaceFile } from '../../types/workspace';
import { getLanguageById } from '../../utils/languages';

interface WorkspaceStatusBarProps {
  activeFile: WorkspaceFile | null;
  cursorLine: number;
  cursorColumn: number;
  isRunning: boolean;
  saveStatus: SaveStatus;
  editorSettings: EditorSettings;
}

export default function WorkspaceStatusBar({
  activeFile,
  cursorLine,
  cursorColumn,
  isRunning,
  saveStatus,
  editorSettings,
}: WorkspaceStatusBarProps) {
  const language = activeFile ? getLanguageById(activeFile.languageId) : null;

  const statusText = isRunning
    ? 'Running...'
    : saveStatus === 'error'
      ? 'Save Error'
      : saveStatus === 'saving'
        ? 'Saving...'
        : saveStatus === 'unsaved'
          ? 'Modified'
          : 'Ready';

  const statusColor = isRunning
    ? 'bg-[var(--ide-warn)] animate-pulse'
    : saveStatus === 'error'
      ? 'bg-[var(--ide-danger)]'
      : saveStatus === 'unsaved' || saveStatus === 'saving'
        ? 'bg-[var(--ide-warn)]'
        : 'bg-[var(--ide-accent-bright)]';

  return (
    <footer
      aria-label="Workspace status bar"
      className="flex h-6 shrink-0 items-center justify-between gap-3 border-t border-[var(--ide-border)] bg-[var(--ide-surface)] px-3 text-[11px] text-[var(--ide-muted)] select-none"
    >
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${statusColor}`} aria-hidden="true" />
        <span className="font-medium text-[var(--ide-text)]">{statusText}</span>
      </div>

      {activeFile && language ? (
        <div className="flex items-center gap-3 overflow-hidden">
          <span className="hidden items-center gap-1 sm:inline-flex">
            <FileCode2 className="h-3 w-3" aria-hidden="true" />
            <span>File</span>
          </span>

          <span className="hidden text-[var(--ide-border-strong)] md:inline">|</span>
          <span className="hidden truncate md:inline">{activeFile.compilerVersion}</span>

          <span className="hidden text-[var(--ide-border-strong)] sm:inline">|</span>
          <span className="inline-flex items-center gap-1">
            <GitBranch className="h-3 w-3" aria-hidden="true" />
            <span className="max-w-[110px] truncate">{activeFile.name}</span>
          </span>

          <span className="text-[var(--ide-border-strong)]">|</span>
          <span>
            Ln {cursorLine}, Col {cursorColumn}
          </span>

          <span className="hidden text-[var(--ide-border-strong)] lg:inline">|</span>
          <span className="hidden lg:inline">Spaces: {editorSettings.tabSize}</span>

          <span className="hidden text-[var(--ide-border-strong)] lg:inline">|</span>
          <span className="hidden lg:inline">UTF-8</span>

          <span className="hidden text-[var(--ide-border-strong)] lg:inline">|</span>
          <span className="hidden lg:inline">{editorSettings.eol}</span>

          <span className="hidden text-[var(--ide-border-strong)] sm:inline">|</span>
          <span className="hidden font-medium text-[var(--ide-text)] sm:inline">
            {language.name}
          </span>
        </div>
      ) : (
        <span>No active file</span>
      )}
    </footer>
  );
}
