import {
  Check,
  Code2,
  FileCode2,
  FolderX,
  PanelLeftClose,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import type { LanguageId, WorkspaceFile } from '../../types/workspace';
import { LANGUAGES } from '../../utils/languages';
import LanguageIcon from './LanguageIcon';

interface LanguageExplorerProps {
  selectedLanguageId: LanguageId;
  files: ReadonlyArray<WorkspaceFile>;
  activeFileId: string | null;
  width?: number;
  isMobile?: boolean;
  onSelectLanguage: (languageId: LanguageId) => void;
  onSelectFile: (fileId: string) => void;
  onRenameFile: (file: WorkspaceFile) => void;
  onDeleteFile: (fileId: string) => void;
  onNewFile: () => void;
  onCollapse?: () => void;
}

export default function LanguageExplorer({
  selectedLanguageId,
  files,
  activeFileId,
  width,
  isMobile = false,
  onSelectLanguage,
  onSelectFile,
  onRenameFile,
  onDeleteFile,
  onNewFile,
  onCollapse,
}: LanguageExplorerProps) {
  return (
    <section
      aria-label="Programming Language Explorer"
      style={!isMobile && width ? { width: `${width}px` } : undefined}
      className={`flex shrink-0 flex-col rounded-lg border border-[var(--ide-border)] bg-[var(--ide-surface)] ${
        isMobile ? 'h-full w-full' : 'h-full min-w-[180px]'
      }`}
    >
      {/* Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--ide-border)] px-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ide-text)]">
          <Code2 className="h-4 w-4 text-[var(--ide-accent-bright)]" aria-hidden="true" />
          <span>Languages</span>
        </div>
        {onCollapse ? (
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse Languages panel"
            aria-label="Collapse Languages panel"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
          >
            <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* New File Button */}
      <div className="p-2.5 pb-2">
        <button
          type="button"
          onClick={onNewFile}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-[var(--ide-accent-border)] bg-[var(--ide-accent-soft)] px-3 text-xs font-semibold text-[var(--ide-accent-bright)] transition-colors hover:bg-[var(--ide-accent)] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New File</span>
        </button>
      </div>

      {/* Language List */}
      <div className="cs-ide-scroll flex-1 overflow-y-auto px-2 pb-2">
        <ul role="listbox" aria-label="Programming languages" className="space-y-1">
          {LANGUAGES.map((lang) => {
            const isSelected = lang.id === selectedLanguageId;
            return (
              <li key={lang.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => onSelectLanguage(lang.id)}
                  className={`flex h-9 w-full items-center justify-between rounded-md px-2.5 text-left text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)] ${
                    isSelected
                      ? 'border border-[var(--ide-accent-border)] bg-[var(--ide-accent-soft)] font-semibold text-[var(--ide-text)]'
                      : 'border border-transparent font-medium text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <LanguageIcon languageId={lang.id} className="h-4 w-4 shrink-0" />
                    <span>{lang.name}</span>
                  </span>
                  {isSelected ? (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--ide-accent-bright)]"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>

        {/* Workspace Files List */}
        <div className="mt-3 border-t border-[var(--ide-border)] pt-2.5">
          <div className="mb-1.5 flex items-center justify-between px-1.5">
            <span className="text-[11px] font-semibold tracking-wider text-[var(--ide-subtle)] uppercase">
              Files ({files.length})
            </span>
          </div>

          {files.length === 0 ? (
            <div className="rounded-md border border-dashed border-[var(--ide-border-strong)] p-3 text-center">
              <FolderX
                className="mx-auto mb-1.5 h-5 w-5 text-[var(--ide-subtle)]"
                aria-hidden="true"
              />
              <p className="text-xs font-medium text-[var(--ide-muted)]">No workspace files</p>
              <p className="mt-0.5 text-[11px] text-[var(--ide-subtle)]">
                Click New File to create one.
              </p>
            </div>
          ) : (
            <ul className="space-y-0.5">
              {files.map((file) => {
                const isActive = file.id === activeFileId;
                const isDirty = file.content !== file.savedContent;

                return (
                  <li
                    key={file.id}
                    className={`group flex items-center justify-between rounded-md px-2 py-1.5 text-xs transition-colors ${
                      isActive
                        ? 'bg-[var(--ide-surface-hover)] font-medium text-[var(--ide-text)]'
                        : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectFile(file.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <FileCode2
                        className="h-3.5 w-3.5 shrink-0 text-[var(--ide-accent-bright)]"
                        aria-hidden="true"
                      />
                      <span className="truncate">{file.name}</span>
                      {isDirty ? (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ide-warn)]"
                          title="Unsaved changes"
                        />
                      ) : null}
                    </button>

                    <div className="ml-1 flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => onRenameFile(file)}
                        title={`Rename ${file.name}`}
                        aria-label={`Rename ${file.name}`}
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteFile(file.id)}
                        title={`Delete ${file.name}`}
                        aria-label={`Delete ${file.name}`}
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-danger)]"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
