import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FileCode2,
  FilePlus,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderX,
  PanelLeftClose,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { memo, type ReactNode, useMemo } from 'react';
import type { BackendFolder, LanguageId, WorkspaceFile } from '../../types/workspace';
import { LANGUAGES } from '../../utils/languages';
import type { EffectiveProjectPermissions } from '../../utils/projectPermissions';
import LanguageIcon from './LanguageIcon';

interface LanguageExplorerProps {
  selectedLanguageId: LanguageId;
  files: ReadonlyArray<WorkspaceFile>;
  activeFileId: string | null;
  width?: number;
  isMobile?: boolean;
  isBackendProjectMode?: boolean;
  folders?: ReadonlyArray<BackendFolder>;
  expandedFolderIds?: ReadonlySet<number>;
  selectedFolderId?: number | null;
  permissions?: EffectiveProjectPermissions;
  isExportingZip?: boolean;
  onSelectLanguage: (languageId: LanguageId) => void;
  onSelectFile: (fileId: string) => void;
  onRenameFile: (file: WorkspaceFile) => void;
  onDeleteFile: (fileId: string) => void;
  onNewFile: (folderId?: number | null) => void;
  onToggleFolder?: (folderId: number) => void;
  onSelectFolder?: (folderId: number | null) => void;
  onNewFolder?: (parentFolderId: number | null) => void;
  onRenameFolder?: (folder: BackendFolder) => void;
  onDeleteFolder?: (folder: BackendFolder) => void;
  onMoveFile?: (file: WorkspaceFile) => void;
  onUploadFiles?: (targetFolderId?: number | null) => void;
  onExportProjectZip?: () => void;
  onExportFolderZip?: (folderId: number) => void;
  onCollapse?: () => void;
}

const LanguageExplorer = memo(function LanguageExplorer({
  selectedLanguageId,
  files,
  activeFileId,
  width,
  isMobile = false,
  isBackendProjectMode = false,
  folders = [],
  expandedFolderIds,
  selectedFolderId = null,
  permissions,
  isExportingZip = false,
  onSelectLanguage,
  onSelectFile,
  onRenameFile,
  onDeleteFile,
  onNewFile,
  onToggleFolder,
  onSelectFolder,
  onNewFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveFile,
  onUploadFiles,
  onExportProjectZip,
  onExportFolderZip,
  onCollapse,
}: LanguageExplorerProps) {
  const canCreateFiles = permissions?.canCreateFiles ?? true;
  const canRenameFiles = permissions?.canRenameFiles ?? true;
  const canDeleteFiles = permissions?.canDeleteFiles ?? true;
  const canMoveFiles = permissions?.canMoveFiles ?? true;
  const canCreateFolders = permissions?.canCreateFolders ?? true;
  const canRenameFolders = permissions?.canRenameFiles ?? true;
  const canDeleteFolders = permissions?.canDeleteFiles ?? true;
  const canUploadFiles = permissions?.canUploadFiles ?? true;
  const canExportZip = permissions?.canExportFiles ?? true;
  const foldersByParent = useMemo(() => {
    const map = new Map<number | null, BackendFolder[]>();
    for (const folder of folders) {
      const parentKey = folder.parent_folder_id ?? null;
      const list = map.get(parentKey) ?? [];
      list.push(folder);
      map.set(parentKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }
    return map;
  }, [folders]);

  const fileStructureKey = useMemo(
    () =>
      files
        .map((f) => `${f.id}:${f.name}:${String(f.folderId ?? '')}`)
        .join('\n'),
    [files]
  );

  const sortedFileIdsByFolder = useMemo(() => {
    const temp = new Map<number | null, WorkspaceFile[]>();
    for (const file of files) {
      const rawFolderId = file.folderId ?? null;
      const folderKey =
        typeof rawFolderId === 'number'
          ? rawFolderId
          : typeof rawFolderId === 'string' && /^\d+$/.test(rawFolderId)
            ? Number(rawFolderId)
            : null;
      const list = temp.get(folderKey) ?? [];
      list.push(file);
      temp.set(folderKey, list);
    }
    const result = new Map<number | null, string[]>();
    for (const [folderKey, list] of temp.entries()) {
      list.sort((a, b) => a.name.localeCompare(b.name));
      result.set(
        folderKey,
        list.map((f) => f.id)
      );
    }
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileStructureKey]);

  const treeIndex = useMemo(() => {
    const fileById = new Map<string, WorkspaceFile>(files.map((f) => [f.id, f]));
    const filesByFolder = new Map<number | null, WorkspaceFile[]>();
    for (const [folderKey, ids] of sortedFileIdsByFolder.entries()) {
      const resolved: WorkspaceFile[] = [];
      for (const id of ids) {
        const item = fileById.get(id);
        if (item) resolved.push(item);
      }
      filesByFolder.set(folderKey, resolved);
    }
    return { foldersByParent, filesByFolder };
  }, [foldersByParent, sortedFileIdsByFolder, files]);

  const renderFileRow = (file: WorkspaceFile, depth: number) => {
    const isActive = file.id === activeFileId;
    const isDirty = file.content !== file.savedContent;

    return (
      <li
        key={file.id}
        style={isBackendProjectMode ? { paddingLeft: `${depth * 12 + 8}px` } : undefined}
        className={`group flex items-center justify-between rounded-md py-1.5 text-xs transition-colors ${
          isBackendProjectMode ? 'pr-2' : 'px-2'
        } ${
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
          {isBackendProjectMode && canMoveFiles && onMoveFile ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onMoveFile(file);
              }}
              title={`Move ${file.name}`}
              aria-label={`Move ${file.name}`}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              <FolderInput className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}

          {canRenameFiles ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRenameFile(file);
              }}
              title={`Rename ${file.name}`}
              aria-label={`Rename ${file.name}`}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}

          {canDeleteFiles ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteFile(file.id);
              }}
              title={`Delete ${file.name}`}
              aria-label={`Delete ${file.name}`}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-danger)]"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </li>
    );
  };

  const renderFolderBranch = (
    parentId: number | null,
    depth: number,
    visited: ReadonlySet<number> = new Set()
  ): ReactNode => {
    const childFolders = (treeIndex.foldersByParent.get(parentId) ?? []).filter(
      (folder) => !visited.has(folder.id)
    );
    const childFiles = treeIndex.filesByFolder.get(parentId) ?? [];

    return (
      <>
        {childFolders.map((folder) => {
          const isExpanded = expandedFolderIds?.has(folder.id) ?? false;
          const isSelected = selectedFolderId === folder.id;
          const nextVisited = new Set(visited);
          nextVisited.add(folder.id);
          const nestedFolders = (treeIndex.foldersByParent.get(folder.id) ?? []).filter(
            (nested) => !nextVisited.has(nested.id)
          );
          const nestedFiles = treeIndex.filesByFolder.get(folder.id) ?? [];
          const isEmpty = nestedFolders.length === 0 && nestedFiles.length === 0;

          return (
            <li key={`folder-${folder.id}`} className="space-y-0.5">
              <div
                style={{ paddingLeft: `${depth * 12 + 4}px` }}
                className={`group flex items-center justify-between rounded-md py-1.5 pr-1.5 text-xs transition-colors ${
                  isSelected
                    ? 'bg-[var(--ide-accent-soft)] font-medium text-[var(--ide-text)]'
                    : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
                }`}
              >
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => {
                    onSelectFolder?.(isSelected ? null : folder.id);
                    onToggleFolder?.(folder.id);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  {isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {isExpanded ? (
                    <FolderOpen
                      className="h-3.5 w-3.5 shrink-0 text-[var(--ide-accent-bright)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Folder
                      className="h-3.5 w-3.5 shrink-0 text-[var(--ide-accent-bright)]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">{folder.name}</span>
                </button>

                <div className="ml-1 flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
                  {canCreateFiles ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNewFile(folder.id);
                      }}
                      title={`New file in ${folder.name}`}
                      aria-label={`New file in ${folder.name}`}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
                    >
                      <FilePlus className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ) : null}

                  {canCreateFolders && onNewFolder ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNewFolder(folder.id);
                      }}
                      title={`New subfolder in ${folder.name}`}
                      aria-label={`New subfolder in ${folder.name}`}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
                    >
                      <FolderPlus className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ) : null}

                  {canExportZip && onExportFolderZip ? (
                    <button
                      type="button"
                      disabled={isExportingZip}
                      onClick={(e) => {
                        e.stopPropagation();
                        onExportFolderZip(folder.id);
                      }}
                      title={`Download ${folder.name} as ZIP`}
                      aria-label={`Download ${folder.name} as ZIP`}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] disabled:opacity-50"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ) : null}

                  {canRenameFolders && onRenameFolder ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRenameFolder(folder);
                      }}
                      title={`Rename ${folder.name}`}
                      aria-label={`Rename ${folder.name}`}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ) : null}

                  {canDeleteFolders && onDeleteFolder ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteFolder(folder);
                      }}
                      title={`Delete ${folder.name}`}
                      aria-label={`Delete ${folder.name}`}
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-danger)]"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>

              {isExpanded ? (
                <ul className="space-y-0.5">
                  {isEmpty ? (
                    <li
                      style={{ paddingLeft: `${(depth + 1) * 12 + 12}px` }}
                      className="py-1 text-[11px] italic text-[var(--ide-subtle)]"
                    >
                      Empty folder
                    </li>
                  ) : (
                    renderFolderBranch(folder.id, depth + 1, nextVisited)
                  )}
                </ul>
              ) : null}
            </li>
          );
        })}

        {childFiles.map((file) => renderFileRow(file, depth))}
      </>
    );
  };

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
          <span>{isBackendProjectMode ? 'Explorer' : 'Languages'}</span>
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

      {/* Action Buttons */}
      <div className="flex gap-1.5 p-2.5 pb-2">
        {canCreateFiles ? (
          <button
            type="button"
            onClick={() => onNewFile(isBackendProjectMode ? selectedFolderId : undefined)}
            className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--ide-accent-border)] bg-[var(--ide-accent-soft)] px-2.5 text-xs font-semibold text-[var(--ide-accent-bright)] transition-colors hover:bg-[var(--ide-accent)] hover:text-white focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New File</span>
          </button>
        ) : (
          <span className="inline-flex h-8 flex-1 items-center justify-center rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2.5 text-xs font-medium text-[var(--ide-muted)]">
            Read-only
          </span>
        )}

        {isBackendProjectMode && canCreateFolders && onNewFolder ? (
          <button
            type="button"
            onClick={() => onNewFolder(selectedFolderId)}
            title="New Folder"
            aria-label="New Folder"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] text-[var(--ide-text)] transition-colors hover:bg-[var(--ide-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}

        {canUploadFiles && onUploadFiles ? (
          <button
            type="button"
            onClick={() => onUploadFiles(isBackendProjectMode ? selectedFolderId : undefined)}
            title="Upload Files"
            aria-label="Upload Files"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] text-[var(--ide-text)] transition-colors hover:bg-[var(--ide-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}

        {canExportZip && onExportProjectZip ? (
          <button
            type="button"
            disabled={isExportingZip}
            onClick={onExportProjectZip}
            title="Download Project ZIP"
            aria-label="Download Project ZIP"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] text-[var(--ide-text)] transition-colors hover:bg-[var(--ide-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Language List + Files/Folders */}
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

        {/* Workspace Files / Folder Tree */}
        <div className="mt-3 border-t border-[var(--ide-border)] pt-2.5">
          <div className="mb-1.5 flex items-center justify-between px-1.5">
            <span className="text-[11px] font-semibold tracking-wider text-[var(--ide-subtle)] uppercase">
              {isBackendProjectMode
                ? `Files (${files.length}) · Folders (${folders.length})`
                : `Files (${files.length})`}
            </span>
          </div>

          {files.length === 0 && (!isBackendProjectMode || folders.length === 0) ? (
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
          ) : isBackendProjectMode ? (
            <ul className="space-y-0.5">{renderFolderBranch(null, 0)}</ul>
          ) : (
            <ul className="space-y-0.5">{files.map((file) => renderFileRow(file, 0))}</ul>
          )}
        </div>
      </div>
    </section>
  );
});

export default LanguageExplorer;
