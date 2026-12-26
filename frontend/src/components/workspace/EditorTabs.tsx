import { Plus, RotateCcw, X } from 'lucide-react';
import type { WorkspaceFile } from '../../types/workspace';
import LanguageIcon from './LanguageIcon';

interface EditorTabsProps {
  files: ReadonlyArray<WorkspaceFile>;
  activeFileId: string | null;
  canReopenClosedTab?: boolean;
  canCreateFiles?: boolean;
  canRenameFiles?: boolean;
  readOnlyReason?: string;
  onSelectTab: (fileId: string) => void;
  onCloseTab: (fileId: string) => void;
  onRenameTab?: (file: WorkspaceFile) => void;
  onReopenClosedTab?: () => void;
  onNewFile: () => void;
}

export default function EditorTabs({
  files,
  activeFileId,
  canReopenClosedTab = false,
  canCreateFiles = true,
  canRenameFiles = true,
  readOnlyReason,
  onSelectTab,
  onCloseTab,
  onRenameTab,
  onReopenClosedTab,
  onNewFile,
}: EditorTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Open files"
      className="cs-ide-scroll flex h-9 shrink-0 items-center overflow-x-auto border-b border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1"
    >
      {files.map((file) => {
        const isActive = file.id === activeFileId;
        const isDirty = file.content !== file.savedContent;

        return (
          <div
            key={file.id}
            className={`group relative flex h-full shrink-0 items-center border-r border-[var(--ide-border)] pr-1.5 pl-2.5 text-xs transition-colors ${
              isActive
                ? 'bg-[var(--ide-editor-bg)] font-medium text-[var(--ide-text)]'
                : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
            }`}
          >
            {isActive ? (
              <span
                className="absolute inset-x-0 top-0 h-[2px] bg-[var(--ide-accent-bright)]"
                aria-hidden="true"
              />
            ) : null}

            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectTab(file.id)}
              onDoubleClick={canRenameFiles ? () => onRenameTab?.(file) : undefined}
              title={
                canRenameFiles && onRenameTab
                  ? `${file.name} (double-click to rename)`
                  : file.name
              }
              className="flex h-full items-center gap-1.5 pr-1.5 focus-visible:outline-none"
            >
              <LanguageIcon languageId={file.languageId} className="h-3.5 w-3.5 shrink-0" />
              <span className="max-w-[130px] truncate">{file.name}</span>
              {isDirty ? (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-[var(--ide-warn)]"
                  title="Unsaved changes"
                  aria-label="Unsaved changes"
                />
              ) : null}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCloseTab(file.id);
              }}
              aria-label={`Close ${file.name}`}
              title={`Close ${file.name}`}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        );
      })}

      <button
        type="button"
        disabled={!canCreateFiles}
        onClick={onNewFile}
        title={
          canCreateFiles
            ? 'New File (Ctrl+Alt+N)'
            : readOnlyReason ?? 'Read-only mode: creating files is disabled'
        }
        aria-label="New file"
        className="ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {canReopenClosedTab && onReopenClosedTab ? (
        <button
          type="button"
          onClick={onReopenClosedTab}
          title="Reopen recently closed tab"
          aria-label="Reopen recently closed tab"
          className="ml-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
