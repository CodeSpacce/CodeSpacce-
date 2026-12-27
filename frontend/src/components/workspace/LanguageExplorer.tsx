import {
  Archive,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  CornerLeftUp,
  Download,
  FileCode2,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  FolderX,
  PanelLeftClose,
  Pencil,
  Plus,
  RotateCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { type KeyboardEvent, useMemo, useRef, useState } from 'react';
import type { LanguageId, WorkspaceFile, WorkspaceFolder } from '../../types/workspace';
import {
  buildFolderTree,
  flattenVisibleTreeItems,
  type FolderTreeNode,
  resolveTreeKeyboardAction,
} from '../../utils/folderTree';
import { LANGUAGES } from '../../utils/languages';
import type { EffectiveProjectPermissions } from '../../utils/projectPermissions';
import { Spinner } from '../ui';
import LanguageIcon from './LanguageIcon';
import { RoleBadge } from './RoleBadge';

interface LanguageExplorerProps {
  selectedLanguageId: LanguageId;
  files: ReadonlyArray<WorkspaceFile>;
  folders?: ReadonlyArray<WorkspaceFolder>;
  currentFolderId?: string | null;
  expandedFolderIds?: ReadonlyArray<string>;
  activeFileId: string | null;
  permissions?: EffectiveProjectPermissions;
  isRemoteLoading?: boolean;
  isExportingZip?: boolean;
  remoteLoadError?: string | null;
  width?: number;
  isMobile?: boolean;
  onSelectLanguage: (languageId: LanguageId) => void;
  onSelectFile: (fileId: string) => void;
  onRenameFile: (file: WorkspaceFile) => void;
  onMoveFile?: (file: WorkspaceFile) => void;
  onDeleteFile: (fileId: string) => void;
  onNewFile: () => void;
  onNewFolder?: (parentFolderId?: string | null) => void;
  onUploadFiles?: (targetFolderId?: string | null) => void;
  onExportProjectZip?: () => void;
  onExportFolderZip?: (folderId: string) => void;
  onNavigateFolder?: (folderId: string | null) => void;
  onToggleFolderExpanded?: (folderId: string) => void;
  onExpandAllFolders?: () => void;
  onCollapseAllFolders?: () => void;
  onRetryLoad?: () => void;
  onCollapse?: () => void;
}

export default function LanguageExplorer({
  selectedLanguageId,
  files,
  folders = [],
  currentFolderId,
  expandedFolderIds,
  activeFileId,
  permissions,
  isRemoteLoading = false,
  isExportingZip = false,
  remoteLoadError = null,
  width,
  isMobile = false,
  onSelectLanguage,
  onSelectFile,
  onRenameFile,
  onMoveFile,
  onDeleteFile,
  onNewFile,
  onNewFolder,
  onExportProjectZip,
  onUploadFiles,
  onExportFolderZip,
  onNavigateFolder,
  onToggleFolderExpanded,
  onExpandAllFolders,
  onCollapseAllFolders,
  onRetryLoad,
  onCollapse,
}: LanguageExplorerProps) {
  const [internalFolderId, setInternalFolderId] = useState<string | null>(null);
  const [internalExpandedIds, setInternalExpandedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const treeButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());

  const scopedFolderId = currentFolderId !== undefined ? currentFolderId : internalFolderId;
  const effectiveExpandedIds =
    expandedFolderIds !== undefined ? expandedFolderIds : internalExpandedIds;
  const canCreateFiles = permissions ? permissions.canCreateFiles : true;
  const canCreateFolders = permissions ? permissions.canCreateFolders : true;
  const canRenameFiles = permissions ? permissions.canRenameFiles : true;
  const canMoveFiles = permissions ? permissions.canMoveFiles : true;
  const canDeleteFiles = permissions ? permissions.canDeleteFiles : true;
  const canUploadFiles = permissions ? permissions.canUploadFiles : true;
  const canExportFiles = permissions ? permissions.canExportFiles : true;
  const readOnlyActionReason =
    permissions?.indicator.bannerTitle ?? 'Read-only mode: this action is disabled';

  const handleNavigateFolder = (nextFolderId: string | null) => {
    if (onNavigateFolder) {
      onNavigateFolder(nextFolderId);
      return;
    }
    setInternalFolderId(nextFolderId);
    if (nextFolderId) {
      setInternalExpandedIds((prev) =>
        prev.includes(nextFolderId) ? prev : [...prev, nextFolderId]
      );
    }
  };

  const handleToggleExpanded = (folderId: string) => {
    if (onToggleFolderExpanded) {
      onToggleFolderExpanded(folderId);
      return;
    }
    setInternalExpandedIds((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId]
    );
  };

  const handleExpandAll = () => {
    if (onExpandAllFolders) {
      onExpandAllFolders();
      return;
    }
    setInternalExpandedIds(folders.map((f) => f.id));
  };

  const handleCollapseAll = () => {
    if (onCollapseAllFolders) {
      onCollapseAllFolders();
      return;
    }
    setInternalExpandedIds([]);
  };

  const tree = useMemo(
    () => buildFolderTree(folders, files, scopedFolderId, searchQuery),
    [folders, files, scopedFolderId, searchQuery]
  );

  const expandedSet = useMemo(() => {
    const merged = new Set(effectiveExpandedIds);
    for (const autoId of tree.autoExpandedIds) {
      merged.add(autoId);
    }
    return merged;
  }, [effectiveExpandedIds, tree.autoExpandedIds]);

  const visibleTreeItems = useMemo(
    () => flattenVisibleTreeItems(tree, expandedSet),
    [tree, expandedSet]
  );

  const hasFolders = folders.length > 0 || tree.nodes.length > 0 || scopedFolderId !== null;
  const allExpanded = folders.length > 0 && folders.every((f) => expandedSet.has(f.id));
  const currentBreadcrumb = tree.breadcrumbs[tree.breadcrumbs.length - 1];
  const isScopedInFolder = scopedFolderId !== null && tree.breadcrumbs.length > 1;

  const setTreeButtonRef = (key: string) => (el: HTMLButtonElement | null) => {
    if (el) {
      treeButtonRefs.current.set(key, el);
    } else {
      treeButtonRefs.current.delete(key);
    }
  };

  const handleTreeKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    itemKey: string
  ) => {
    const action = resolveTreeKeyboardAction(visibleTreeItems, itemKey, event.key, {
      shiftKey: event.shiftKey,
      scopedFolderId,
      scopeParentFolderId: tree.parentFolderId,
    });
    if (!action) return;

    event.preventDefault();
    if (action.type === 'focus') {
      treeButtonRefs.current.get(action.targetKey)?.focus();
    } else if (action.type === 'toggle-expand') {
      handleToggleExpanded(action.folderId);
    } else if (action.type === 'navigate-folder') {
      handleNavigateFolder(action.folderId);
    }
  };

  const renderFileRow = (file: WorkspaceFile, depth: number) => {
    const isActive = file.id === activeFileId;
    const isDirty = file.content !== file.savedContent;
    const itemKey = `file:${file.id}`;

    return (
      <li
        key={file.id}
        role="treeitem"
        aria-level={depth + 1}
        aria-selected={isActive}
        data-tree-key={itemKey}
        style={{ paddingLeft: `${8 + depth * 12}px` }}
        className={`group flex items-center justify-between rounded-md pr-2 py-1 text-xs transition-colors ${
          isActive
            ? 'bg-[var(--ide-surface-hover)] font-medium text-[var(--ide-text)]'
            : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
        }`}
      >
        <button
          ref={setTreeButtonRef(itemKey)}
          type="button"
          onClick={() => onSelectFile(file.id)}
          onKeyDown={(e) => handleTreeKeyDown(e, itemKey)}
          title={file.filePath || file.name}
          className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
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
          {onMoveFile ? (
            <button
              type="button"
              disabled={!canMoveFiles}
              onClick={() => onMoveFile(file)}
              title={canMoveFiles ? `Move ${file.name}` : readOnlyActionReason}
              aria-label={`Move ${file.name}`}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-accent-bright)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <FolderInput className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            disabled={!canRenameFiles}
            onClick={() => onRenameFile(file)}
            title={canRenameFiles ? `Rename ${file.name}` : readOnlyActionReason}
            aria-label={`Rename ${file.name}`}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={!canDeleteFiles}
            onClick={() => onDeleteFile(file.id)}
            title={canDeleteFiles ? `Delete ${file.name}` : readOnlyActionReason}
            aria-label={`Delete ${file.name}`}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-danger)] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      </li>
    );
  };

  const renderFolderNode = (node: FolderTreeNode) => {
    const isExpanded = expandedSet.has(node.folder.id);
    const isVirtual = node.folder.id.startsWith('vfolder:');
    const hasChildren = node.children.length > 0 || node.files.length > 0;
    const folderKey = `folder:${node.folder.id}`;

    return (
      <li
        key={node.folder.id}
        role="treeitem"
        aria-level={node.depth + 1}
        aria-expanded={isExpanded}
        aria-selected={scopedFolderId === node.folder.id}
        data-tree-key={folderKey}
        className="space-y-0.5"
      >
        <div
          style={{ paddingLeft: `${4 + node.depth * 12}px` }}
          className="group flex items-center justify-between rounded-md pr-1.5 py-1 text-xs text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
        >
          <button
            ref={setTreeButtonRef(folderKey)}
            type="button"
            onClick={() => handleToggleExpanded(node.folder.id)}
            onDoubleClick={() => {
              if (!isVirtual) handleNavigateFolder(node.folder.id);
            }}
            onKeyDown={(e) => handleTreeKeyDown(e, folderKey)}
            title={
              isVirtual
                ? node.folder.path
                : `${node.folder.path} (click to toggle, double-click or open to focus)`
            }
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
          >
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--ide-subtle)]" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--ide-subtle)]" aria-hidden="true" />
            )}
            {isExpanded ? (
              <FolderOpen
                className="h-3.5 w-3.5 shrink-0 text-[var(--ide-warn)]"
                aria-hidden="true"
              />
            ) : (
              <Folder
                className="h-3.5 w-3.5 shrink-0 text-[var(--ide-warn)]"
                aria-hidden="true"
              />
            )}
            <span className="truncate">{node.folder.name}</span>
          </button>

          <div className="ml-1 flex shrink-0 items-center gap-1">
            <span className="text-[10px] text-[var(--ide-subtle)] tabular-nums">
              {node.totalFileCount}
            </span>
            {!isVirtual && onExportFolderZip ? (
              <button
                type="button"
                disabled={isExportingZip || !canExportFiles}
                onClick={() => onExportFolderZip(node.folder.id)}
                title={
                  canExportFiles
                    ? `Download ${node.folder.name} as ZIP`
                    : readOnlyActionReason
                }
                aria-label={`Download ${node.folder.name} as ZIP`}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] opacity-75 transition-opacity hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-accent-bright)] disabled:cursor-not-allowed disabled:opacity-40 group-hover:opacity-100"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
              </button>
            ) : null}
            {!isVirtual && onNewFolder ? (
              <button
                type="button"
                disabled={!canCreateFolders}
                onClick={() => onNewFolder(node.folder.id)}
                title={
                  canCreateFolders
                    ? `New subfolder in ${node.folder.name}`
                    : readOnlyActionReason
                }
                aria-label={`New subfolder in ${node.folder.name}`}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] opacity-75 transition-opacity hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-accent-bright)] disabled:cursor-not-allowed disabled:opacity-35 group-hover:opacity-100"
              >
                <FolderPlus className="h-3 w-3" aria-hidden="true" />
              </button>
            ) : null}
            {!isVirtual ? (
              <button
                type="button"
                onClick={() => handleNavigateFolder(node.folder.id)}
                title={`Open folder ${node.folder.name}`}
                aria-label={`Open folder ${node.folder.name}`}
                className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] opacity-75 transition-opacity hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-accent-bright)] group-hover:opacity-100"
              >
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        {isExpanded ? (
          hasChildren ? (
            <ul role="group" className="space-y-0.5">
              {node.children.map((child) => renderFolderNode(child))}
              {node.files.map((file) => renderFileRow(file, node.depth + 1))}
            </ul>
          ) : (
            <p
              style={{ paddingLeft: `${26 + node.depth * 12}px` }}
              className="py-1 text-[11px] italic text-[var(--ide-subtle)]"
            >
              (empty folder)
            </p>
          )
        ) : null}
      </li>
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
      <div className="flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-[var(--ide-border)] px-3">
        <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[var(--ide-text)]">
          <Code2 className="h-4 w-4 shrink-0 text-[var(--ide-accent-bright)]" aria-hidden="true" />
          <span className="truncate">Languages</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {permissions?.isReadOnly ? <RoleBadge permissions={permissions} compact /> : null}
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
      </div>

      {/* New File & New Folder Actions */}
      <div className="flex items-center gap-1.5 p-2.5 pb-2">
        <button
          type="button"
          disabled={!canCreateFiles}
          onClick={onNewFile}
          title={
            !canCreateFiles
              ? readOnlyActionReason
              : isScopedInFolder && currentBreadcrumb
                ? `Create new file inside ${currentBreadcrumb.path}`
                : 'Create new file'
          }
          className="inline-flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--ide-accent-border)] bg-[var(--ide-accent-soft)] px-2.5 text-xs font-semibold text-[var(--ide-accent-bright)] transition-colors hover:bg-[var(--ide-accent)] hover:text-white disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-[var(--ide-accent-soft)] disabled:hover:text-[var(--ide-accent-bright)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {isScopedInFolder && currentBreadcrumb
              ? `New File (${currentBreadcrumb.name}/)`
              : 'New File'}
          </span>
        </button>

        {onNewFolder ? (
          <button
            type="button"
            disabled={!canCreateFolders}
            onClick={() => onNewFolder(scopedFolderId)}
            title={
              !canCreateFolders
                ? readOnlyActionReason
                : isScopedInFolder && currentBreadcrumb
                  ? `Create new folder inside ${currentBreadcrumb.path}`
                  : 'Create new folder'
            }
            aria-label="New Folder"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--ide-border-strong)] bg-[var(--ide-surface-2)] text-[var(--ide-muted)] transition-colors hover:border-[var(--ide-accent-border)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-accent-bright)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Language List & Folder Explorer */}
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

        {/* Workspace Files & Folders Section */}
        <div className="mt-3 border-t border-[var(--ide-border)] pt-2.5">
          <div className="mb-1.5 flex items-center justify-between gap-1 px-1.5">
            <span className="text-[11px] font-semibold tracking-wider text-[var(--ide-subtle)] uppercase">
              Files ({files.length})
            </span>

            <div className="flex items-center gap-0.5">
              {onUploadFiles ? (
                <button
                  type="button"
                  disabled={!canUploadFiles}
                  onClick={() => onUploadFiles(scopedFolderId)}
                  title={
                    !canUploadFiles
                      ? readOnlyActionReason
                      : isScopedInFolder && currentBreadcrumb
                        ? `Upload files into ${currentBreadcrumb.path}`
                        : 'Upload files'
                  }
                  aria-label="Upload files"
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-accent-bright)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Upload className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}

              {onExportProjectZip ? (
                <button
                  type="button"
                  disabled={isExportingZip || !canExportFiles}
                  onClick={onExportProjectZip}
                  title={
                    !canExportFiles
                      ? readOnlyActionReason
                      : isExportingZip
                        ? 'Exporting ZIP archive...'
                        : 'Download project as ZIP'
                  }
                  aria-label="Download project as ZIP"
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-accent-bright)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Archive className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}

              {onNewFolder ? (
                <button
                  type="button"
                  disabled={!canCreateFolders}
                  onClick={() => onNewFolder(scopedFolderId)}
                  title={
                    !canCreateFolders
                      ? readOnlyActionReason
                      : isScopedInFolder && currentBreadcrumb
                        ? `New folder inside ${currentBreadcrumb.path}`
                        : 'New folder in root'
                  }
                  aria-label="Create folder"
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-accent-bright)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <FolderPlus className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}

              {folders.length > 0 ? (
                <button
                  type="button"
                  onClick={allExpanded ? handleCollapseAll : handleExpandAll}
                  title={allExpanded ? 'Collapse all folders' : 'Expand all folders'}
                  aria-label={allExpanded ? 'Collapse all folders' : 'Expand all folders'}
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
                >
                  {allExpanded ? (
                    <ChevronsDownUp className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronsUpDown className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>
              ) : null}

              {onRetryLoad ? (
                <button
                  type="button"
                  onClick={onRetryLoad}
                  title="Refresh files and folders from server"
                  aria-label="Refresh files and folders from server"
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--ide-subtle)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
                >
                  <RotateCw
                    className={`h-3 w-3 ${isRemoteLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              ) : null}
            </div>
          </div>

          {/* Search Filter for Explorer */}
          {files.length > 3 || hasFolders || searchQuery ? (
            <div className="relative mb-2 px-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-[var(--ide-subtle)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter files & folders..."
                aria-label="Filter files and folders"
                className="h-7 w-full rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] pr-6 pl-7 text-[11px] text-[var(--ide-text)] placeholder:text-[var(--ide-subtle)] focus:border-[var(--ide-accent-bright)] focus:outline-none"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear explorer filter"
                  className="absolute top-1/2 right-2 inline-flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded text-[var(--ide-subtle)] hover:text-[var(--ide-text)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Folder Breadcrumbs */}
          {hasFolders ? (
            <nav
              aria-label="Folder breadcrumbs"
              className="mb-2 flex flex-wrap items-center gap-1 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1.5 py-1 text-[11px]"
            >
              {isScopedInFolder ? (
                <button
                  type="button"
                  onClick={() => handleNavigateFolder(tree.parentFolderId)}
                  title="Up one folder"
                  aria-label="Up one folder"
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
                >
                  <CornerLeftUp className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}

              {tree.breadcrumbs.map((crumb, index) => {
                const isLast = index === tree.breadcrumbs.length - 1;
                return (
                  <span key={crumb.id ?? 'root'} className="inline-flex min-w-0 items-center gap-1">
                    {index > 0 ? (
                      <span className="text-[var(--ide-subtle)]" aria-hidden="true">
                        /
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => handleNavigateFolder(crumb.id)}
                      aria-current={isLast ? 'location' : undefined}
                      className={`max-w-[92px] truncate rounded px-1 py-0.5 text-left transition-colors ${
                        isLast
                          ? 'font-semibold text-[var(--ide-text)]'
                          : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
                      }`}
                    >
                      {crumb.name}
                    </button>
                  </span>
                );
              })}
            </nav>
          ) : null}

          {isRemoteLoading && files.length === 0 && folders.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] p-3 text-xs text-[var(--ide-muted)]">
              <Spinner size="sm" label="Loading folders and files" />
              <span>Loading explorer...</span>
            </div>
          ) : remoteLoadError ? (
            <div className="rounded-md border border-[var(--ide-danger)]/40 bg-[var(--ide-danger-soft)] p-2.5 text-xs text-[var(--ide-danger)]">
              <p className="font-medium">Unable to load folders</p>
              <p className="mt-0.5 text-[11px] opacity-90">{remoteLoadError}</p>
              {onRetryLoad ? (
                <button
                  type="button"
                  onClick={onRetryLoad}
                  className="mt-2 rounded border border-[var(--ide-danger)]/40 px-2 py-0.5 text-[11px] font-medium hover:bg-[var(--ide-danger)]/10"
                >
                  Retry
                </button>
              ) : null}
            </div>
          ) : tree.nodes.length === 0 && tree.files.length === 0 ? (
            searchQuery ? (
              <div className="rounded-md border border-dashed border-[var(--ide-border-strong)] p-3 text-center">
                <p className="text-xs font-medium text-[var(--ide-muted)]">
                  No matching files or folders
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="mt-1.5 text-[11px] font-medium text-[var(--ide-accent-bright)] hover:underline"
                >
                  Clear filter
                </button>
              </div>
            ) : isScopedInFolder ? (
              <div className="rounded-md border border-dashed border-[var(--ide-border-strong)] p-3 text-center">
                <FolderX
                  className="mx-auto mb-1.5 h-5 w-5 text-[var(--ide-subtle)]"
                  aria-hidden="true"
                />
                <p className="text-xs font-medium text-[var(--ide-muted)]">This folder is empty</p>
                <button
                  type="button"
                  onClick={() => handleNavigateFolder(tree.parentFolderId)}
                  className="mt-1.5 text-[11px] font-medium text-[var(--ide-accent-bright)] hover:underline"
                >
                  Back to parent
                </button>
              </div>
            ) : (
              <div className="rounded-md border border-dashed border-[var(--ide-border-strong)] p-3 text-center">
                <FolderX
                  className="mx-auto mb-1.5 h-5 w-5 text-[var(--ide-subtle)]"
                  aria-hidden="true"
                />
                <p className="text-xs font-medium text-[var(--ide-muted)]">No workspace files</p>
                <p className="mt-0.5 text-[11px] text-[var(--ide-subtle)]">
                  {canCreateFiles
                    ? 'Click New File to create one.'
                    : 'Read-only access — no files in this project.'}
                </p>
              </div>
            )
          ) : (
            <ul role="tree" aria-label="Project folders and files" className="space-y-0.5">
              {tree.nodes.map((node) => renderFolderNode(node))}
              {tree.files.map((file) => renderFileRow(file, 0))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
