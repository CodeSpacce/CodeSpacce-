import type { WorkspaceFile, WorkspaceFolder } from '../types/workspace';

function normalizeFolderId(folderId: string | number | null | undefined): string | null {
  if (folderId === null || folderId === undefined) return null;
  if (typeof folderId === 'number') {
    return Number.isFinite(folderId) ? String(folderId) : null;
  }
  const trimmed = folderId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export interface FolderBreadcrumbItem {
  id: string | null;
  name: string;
  path: string;
}

export interface FolderTreeNode {
  folder: WorkspaceFolder;
  children: FolderTreeNode[];
  files: WorkspaceFile[];
  totalFileCount: number;
  depth: number;
}

export interface FolderTreeResult {
  nodes: FolderTreeNode[];
  files: WorkspaceFile[];
  breadcrumbs: FolderBreadcrumbItem[];
  parentFolderId: string | null;
  autoExpandedIds: string[];
}

export function resolveFolderPaths(
  rawFolders: ReadonlyArray<Omit<WorkspaceFolder, 'path'> & { path?: string }>
): WorkspaceFolder[] {
  const byId = new Map(rawFolders.map((f) => [f.id, f]));
  const cache = new Map<string, string>();

  const computePath = (folderId: string, stack = new Set<string>()): string => {
    const existing = cache.get(folderId);
    if (existing !== undefined) return existing;

    const folder = byId.get(folderId);
    if (!folder) return '';
    if (stack.has(folderId)) return folder.name;

    stack.add(folderId);
    let resolved = folder.name;
    if (folder.parentFolderId && byId.has(folder.parentFolderId)) {
      const parentPath = computePath(folder.parentFolderId, stack);
      if (parentPath) {
        resolved = `${parentPath}/${folder.name}`;
      }
    }
    stack.delete(folderId);
    cache.set(folderId, resolved);
    return resolved;
  };

  return rawFolders
    .map((f) => ({
      id: f.id,
      name: f.name,
      parentFolderId: f.parentFolderId ?? null,
      path: computePath(f.id),
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function getFolderBreadcrumbs(
  folders: ReadonlyArray<WorkspaceFolder>,
  currentFolderId: string | null
): FolderBreadcrumbItem[] {
  const crumbs: FolderBreadcrumbItem[] = [{ id: null, name: 'Root', path: '' }];
  if (!currentFolderId) return crumbs;

  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: FolderBreadcrumbItem[] = [];
  const visited = new Set<string>();
  let cursor: WorkspaceFolder | undefined = byId.get(currentFolderId);

  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    chain.push({
      id: cursor.id,
      name: cursor.name,
      path: cursor.path || cursor.name,
    });
    cursor = cursor.parentFolderId ? byId.get(cursor.parentFolderId) : undefined;
  }

  chain.reverse();
  return [...crumbs, ...chain];
}

export function getParentFolderId(
  folders: ReadonlyArray<WorkspaceFolder>,
  currentFolderId: string | null
): string | null {
  if (!currentFolderId) return null;
  const folder = folders.find((f) => f.id === currentFolderId);
  return folder?.parentFolderId ?? null;
}

export function getFolderAncestorIds(
  folders: ReadonlyArray<WorkspaceFolder>,
  folderId: string | number | null | undefined,
  includeSelf = true
): string[] {
  const normalizedId = normalizeFolderId(folderId);
  if (!normalizedId) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const start = byId.get(normalizedId);
  if (!start) return [];

  const ancestors: string[] = [];
  const visited = new Set<string>();
  let cursor: WorkspaceFolder | undefined = includeSelf
    ? start
    : start.parentFolderId
      ? byId.get(start.parentFolderId)
      : undefined;

  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    ancestors.push(cursor.id);
    cursor = cursor.parentFolderId ? byId.get(cursor.parentFolderId) : undefined;
  }

  ancestors.reverse();
  return ancestors;
}

export function getAncestorFolderIdsForFile(
  folders: ReadonlyArray<WorkspaceFolder>,
  file: Pick<WorkspaceFile, 'folderId' | 'filePath'> | null | undefined
): string[] {
  if (!file) return [];
  const pathLookup = new Map(folders.map((f) => [f.path, f.id]));

  let cursorId: string | null = normalizeFolderId(file.folderId);
  if (!cursorId && file.filePath && file.filePath.includes('/')) {
    const parentPath = file.filePath.slice(0, file.filePath.lastIndexOf('/'));
    cursorId = pathLookup.get(parentPath) ?? null;
  }

  return getFolderAncestorIds(folders, cursorId, true);
}

/**
 * Validates a folder name against backend schema rules and sibling uniqueness.
 */
export function validateFolderName(
  rawName: string,
  folders: ReadonlyArray<Pick<WorkspaceFolder, 'id' | 'name' | 'parentFolderId'>>,
  parentFolderId: string | null = null
): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return 'Folder name cannot be blank.';
  }
  if (trimmed.length > 255) {
    return 'Folder name must be 255 characters or fewer.';
  }
  if (trimmed.includes('\0') || trimmed.includes('/') || trimmed.includes('\\')) {
    return 'Folder name cannot contain path separators or null bytes.';
  }
  if (trimmed === '.' || trimmed === '..') {
    return "Folder name cannot be '.' or '..'.";
  }

  const normalizedParentId = parentFolderId ?? null;
  const hasDuplicateSibling = folders.some(
    (folder) =>
      !folder.id.startsWith('vfolder:') &&
      (folder.parentFolderId ?? null) === normalizedParentId &&
      folder.name === trimmed
  );
  if (hasDuplicateSibling) {
    return 'A folder with this name already exists in this location.';
  }

  return null;
}

/**
 * Returns expanded folder IDs including the target folder and all of its ancestors
 * while preserving any folders the user already had expanded.
 */
export function expandFolderAndAncestors(
  folders: ReadonlyArray<WorkspaceFolder>,
  existingExpandedIds: ReadonlyArray<string>,
  targetFolderId: string | number | null | undefined
): string[] {
  const normalizedTargetId = normalizeFolderId(targetFolderId);
  if (!normalizedTargetId) {
    return [...existingExpandedIds];
  }
  const nextExpanded = new Set(existingExpandedIds);
  for (const id of getFolderAncestorIds(folders, normalizedTargetId, true)) {
    nextExpanded.add(id);
  }
  return [...nextExpanded];
}

/**
 * Merges a newly created folder into the tree with resolved hierarchy paths and
 * expands its ancestor chain while preserving any previously expanded folders.
 */
export function applyCreatedFolderToTree(
  existingFolders: ReadonlyArray<WorkspaceFolder>,
  createdFolder: WorkspaceFolder,
  existingExpandedIds: ReadonlyArray<string>,
  parentFolderId: string | null
): {
  folders: WorkspaceFolder[];
  createdFolder: WorkspaceFolder;
  expandedFolderIds: string[];
} {
  const folders = resolveFolderPaths([
    ...existingFolders.filter((f) => f.id !== createdFolder.id),
    createdFolder,
  ]);
  const resolvedCreated = folders.find((f) => f.id === createdFolder.id) ?? createdFolder;

  return {
    folders,
    createdFolder: resolvedCreated,
    expandedFolderIds: expandFolderAndAncestors(folders, existingExpandedIds, parentFolderId),
  };
}

/**
 * Computes the relative POSIX display path for a file moved into targetFolderId.
 */
export function resolveMovedFileTargetPath(
  fileName: string,
  targetFolderId: string | null,
  folders: ReadonlyArray<Pick<WorkspaceFolder, 'id' | 'path'>>
): string {
  if (!targetFolderId) return fileName;
  const targetFolder = folders.find((f) => f.id === targetFolderId);
  return targetFolder ? `${targetFolder.path}/${fileName}` : fileName;
}

/**
 * Validates moving a workspace file into targetFolderId (or null for root),
 * checking destination existence, path length, no-op location, and duplicate filenames.
 */
export function validateFileMove(
  file: Pick<WorkspaceFile, 'id' | 'name' | 'folderId' | 'filePath'>,
  targetFolderId: string | null,
  folders: ReadonlyArray<WorkspaceFolder>,
  files: ReadonlyArray<Pick<WorkspaceFile, 'id' | 'name' | 'folderId' | 'filePath'>>
): string | null {
  if (targetFolderId && targetFolderId.startsWith('vfolder:')) {
    return 'Cannot move a file into a virtual path segment. Create a workspace folder first.';
  }

  const normalizedTargetId = targetFolderId ?? null;
  const realFolders = folders.filter((f) => !f.id.startsWith('vfolder:'));

  if (
    normalizedTargetId !== null &&
    !realFolders.some((folder) => folder.id === normalizedTargetId)
  ) {
    return 'Selected destination folder does not exist.';
  }

  const currentFolderId = normalizeFolderId(file.folderId);
  const isVirtualPathOnly =
    currentFolderId === null && Boolean(file.filePath && file.filePath.includes('/'));
  if (currentFolderId === normalizedTargetId && !isVirtualPathOnly) {
    return 'File is already in the selected destination folder.';
  }

  const resolvedPath = resolveMovedFileTargetPath(file.name, normalizedTargetId, realFolders);
  if (resolvedPath.length > 1024) {
    return 'File path must be 1024 characters or fewer.';
  }

  const hasDuplicate = files.some(
    (other) =>
      other.id !== file.id &&
      ((normalizeFolderId(other.folderId) === normalizedTargetId && other.name === file.name) ||
        (other.filePath !== undefined && other.filePath === resolvedPath))
  );
  if (hasDuplicate) {
    return 'A file with this name already exists in the destination folder.';
  }

  return null;
}

/**
 * Updates file metadata in workspace state after a successful move while preserving
 * any unsaved editor content buffer and expanding destination ancestor folders.
 */
export function applyMovedFileToTree(
  existingFiles: ReadonlyArray<WorkspaceFile>,
  movedFile: WorkspaceFile,
  folders: ReadonlyArray<WorkspaceFolder>,
  existingExpandedIds: ReadonlyArray<string>
): {
  files: WorkspaceFile[];
  movedFile: WorkspaceFile;
  expandedFolderIds: string[];
} {
  let updatedEntry = movedFile;
  const nextFiles = existingFiles.map((existing) => {
    if (existing.id !== movedFile.id) return existing;
    const hasUnsavedBuffer = existing.content !== existing.savedContent;
    updatedEntry = {
      ...existing,
      name: movedFile.name,
      folderId: movedFile.folderId ?? null,
      filePath: movedFile.filePath,
      languageId: movedFile.languageId,
      savedContent: movedFile.savedContent,
      content: hasUnsavedBuffer ? existing.content : movedFile.content,
      updatedAt: movedFile.updatedAt,
    };
    return updatedEntry;
  });

  return {
    files: nextFiles,
    movedFile: updatedEntry,
    expandedFolderIds: expandFolderAndAncestors(
      folders,
      existingExpandedIds,
      movedFile.folderId ?? null
    ),
  };
}

export function resolveFileDisplayPath(
  file: Pick<WorkspaceFile, 'name' | 'filePath' | 'folderId'>,
  folders: ReadonlyArray<WorkspaceFolder>
): string {
  if (file.filePath && file.filePath.trim()) {
    return file.filePath;
  }
  const normalizedFolderId = normalizeFolderId(file.folderId);
  if (normalizedFolderId) {
    const folder = folders.find((f) => f.id === normalizedFolderId);
    if (folder) {
      return `${folder.path}/${file.name}`;
    }
  }
  return file.name;
}

/**
 * Combines backend folders with any virtual nested folder segments from local
 * filePath strings so all files sit cleanly inside a single consistent hierarchy.
 */
function mergeVirtualFoldersFromFiles(
  folders: ReadonlyArray<WorkspaceFolder>,
  files: ReadonlyArray<WorkspaceFile>
): { allFolders: WorkspaceFolder[]; resolvedFileFolderMap: Map<string, string | null> } {
  const normalizedFolders = resolveFolderPaths(folders);
  const folderById = new Map(normalizedFolders.map((f) => [f.id, f]));
  const folderIdByPath = new Map(normalizedFolders.map((f) => [f.path, f.id]));
  const virtualFolders: WorkspaceFolder[] = [...normalizedFolders];
  const resolvedFileFolderMap = new Map<string, string | null>();

  for (const file of files) {
    const normalizedFolderId = normalizeFolderId(file.folderId);
    if (normalizedFolderId && folderById.has(normalizedFolderId)) {
      resolvedFileFolderMap.set(file.id, normalizedFolderId);
      continue;
    }

    const rawPath = file.filePath?.trim();
    if (!rawPath || !rawPath.includes('/')) {
      resolvedFileFolderMap.set(file.id, null);
      continue;
    }

    const segments = rawPath.split('/').filter(Boolean);
    if (segments.length <= 1) {
      resolvedFileFolderMap.set(file.id, null);
      continue;
    }

    let parentId: string | null = null;
    let runningPath = '';
    for (let i = 0; i < segments.length - 1; i += 1) {
      const segment = segments[i];
      runningPath = runningPath ? `${runningPath}/${segment}` : segment;
      let existingId = folderIdByPath.get(runningPath);
      if (!existingId) {
        existingId = `vfolder:${runningPath}`;
        const vFolder: WorkspaceFolder = {
          id: existingId,
          name: segment,
          parentFolderId: parentId,
          path: runningPath,
          createdAt: file.createdAt,
          updatedAt: file.updatedAt,
        };
        virtualFolders.push(vFolder);
        folderById.set(existingId, vFolder);
        folderIdByPath.set(runningPath, existingId);
      }
      parentId = existingId;
    }
    resolvedFileFolderMap.set(file.id, parentId);
  }

  return {
    allFolders: virtualFolders.sort((a, b) => a.path.localeCompare(b.path)),
    resolvedFileFolderMap,
  };
}

export function buildFolderTree(
  folders: ReadonlyArray<WorkspaceFolder>,
  files: ReadonlyArray<WorkspaceFile>,
  rootFolderId: string | null = null,
  searchQuery = ''
): FolderTreeResult {
  const { allFolders, resolvedFileFolderMap } = mergeVirtualFoldersFromFiles(folders, files);
  const validRootId =
    rootFolderId && allFolders.some((f) => f.id === rootFolderId) ? rootFolderId : null;

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const childrenByParent = new Map<string | null, WorkspaceFolder[]>();
  for (const folder of allFolders) {
    const key = folder.parentFolderId ?? null;
    const list = childrenByParent.get(key) ?? [];
    list.push(folder);
    childrenByParent.set(key, list);
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const filesByFolder = new Map<string | null, WorkspaceFile[]>();
  for (const file of files) {
    const key = resolvedFileFolderMap.get(file.id) ?? null;
    const list = filesByFolder.get(key) ?? [];
    list.push(file);
    filesByFolder.set(key, list);
  }
  for (const list of filesByFolder.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  const autoExpandedIds: string[] = [];
  const visited = new Set<string>();

  const buildNode = (folder: WorkspaceFolder, depth: number): FolderTreeNode => {
    if (visited.has(folder.id)) {
      return { folder, children: [], files: [], totalFileCount: 0, depth };
    }
    visited.add(folder.id);

    const rawChildFolders = childrenByParent.get(folder.id) ?? [];
    const builtChildren = rawChildFolders.map((child) => buildNode(child, depth + 1));
    const directFiles = filesByFolder.get(folder.id) ?? [];

    if (!trimmedQuery) {
      const childTotal = builtChildren.reduce((sum, node) => sum + node.totalFileCount, 0);
      return {
        folder,
        children: builtChildren,
        files: directFiles,
        totalFileCount: directFiles.length + childTotal,
        depth,
      };
    }

    const folderMatches =
      folder.name.toLowerCase().includes(trimmedQuery) ||
      folder.path.toLowerCase().includes(trimmedQuery);
    const matchingFiles = folderMatches
      ? directFiles
      : directFiles.filter(
          (file) =>
            file.name.toLowerCase().includes(trimmedQuery) ||
            (file.filePath?.toLowerCase().includes(trimmedQuery) ?? false)
        );
    const matchingChildren = builtChildren.filter(
      (child) =>
        child.totalFileCount > 0 || child.folder.name.toLowerCase().includes(trimmedQuery)
    );

    if (matchingChildren.length > 0 || matchingFiles.length > 0) {
      autoExpandedIds.push(folder.id);
    }

    const childTotal = matchingChildren.reduce((sum, node) => sum + node.totalFileCount, 0);
    return {
      folder,
      children: matchingChildren,
      files: matchingFiles,
      totalFileCount: matchingFiles.length + childTotal,
      depth,
    };
  };

  const rootChildFolders = childrenByParent.get(validRootId) ?? [];
  const builtNodes = rootChildFolders
    .map((folder) => buildNode(folder, 0))
    .filter(
      (node) =>
        !trimmedQuery ||
        node.totalFileCount > 0 ||
        node.folder.name.toLowerCase().includes(trimmedQuery)
    );

  const rootDirectFiles = (filesByFolder.get(validRootId) ?? []).filter(
    (file) =>
      !trimmedQuery ||
      file.name.toLowerCase().includes(trimmedQuery) ||
      (file.filePath?.toLowerCase().includes(trimmedQuery) ?? false)
  );

  return {
    nodes: builtNodes,
    files: rootDirectFiles,
    breadcrumbs: getFolderBreadcrumbs(allFolders, validRootId),
    parentFolderId: getParentFolderId(allFolders, validRootId),
    autoExpandedIds,
  };
}

export interface VisibleExplorerTreeItem {
  key: string;
  kind: 'folder' | 'file';
  id: string;
  parentKey: string | null;
  isExpanded: boolean;
  isVirtual: boolean;
  hasChildren: boolean;
  depth: number;
}

export function flattenVisibleTreeItems(
  tree: Pick<FolderTreeResult, 'nodes' | 'files'>,
  expandedIds: ReadonlySet<string>
): VisibleExplorerTreeItem[] {
  const result: VisibleExplorerTreeItem[] = [];

  const visitFolder = (node: FolderTreeNode, parentKey: string | null) => {
    const folderKey = `folder:${node.folder.id}`;
    const isExpanded = expandedIds.has(node.folder.id);
    const hasChildren = node.children.length > 0 || node.files.length > 0;

    result.push({
      key: folderKey,
      kind: 'folder',
      id: node.folder.id,
      parentKey,
      isExpanded,
      isVirtual: node.folder.id.startsWith('vfolder:'),
      hasChildren,
      depth: node.depth,
    });

    if (isExpanded) {
      for (const child of node.children) {
        visitFolder(child, folderKey);
      }
      for (const file of node.files) {
        result.push({
          key: `file:${file.id}`,
          kind: 'file',
          id: file.id,
          parentKey: folderKey,
          isExpanded: false,
          isVirtual: false,
          hasChildren: false,
          depth: node.depth + 1,
        });
      }
    }
  };

  for (const node of tree.nodes) {
    visitFolder(node, null);
  }
  for (const file of tree.files) {
    result.push({
      key: `file:${file.id}`,
      kind: 'file',
      id: file.id,
      parentKey: null,
      isExpanded: false,
      isVirtual: false,
      hasChildren: false,
      depth: 0,
    });
  }

  return result;
}

export type TreeKeyboardAction =
  | { type: 'focus'; targetKey: string }
  | { type: 'toggle-expand'; folderId: string }
  | { type: 'navigate-folder'; folderId: string | null }
  | null;

export function resolveTreeKeyboardAction(
  items: ReadonlyArray<VisibleExplorerTreeItem>,
  currentKey: string,
  key: string,
  options: {
    shiftKey?: boolean;
    scopedFolderId: string | null;
    scopeParentFolderId: string | null;
  }
): TreeKeyboardAction {
  const index = items.findIndex((item) => item.key === currentKey);
  if (index === -1) return null;
  const current = items[index];

  switch (key) {
    case 'ArrowDown': {
      const next = items[index + 1];
      return next ? { type: 'focus', targetKey: next.key } : null;
    }
    case 'ArrowUp': {
      const prev = items[index - 1];
      return prev ? { type: 'focus', targetKey: prev.key } : null;
    }
    case 'Home': {
      const first = items[0];
      return first ? { type: 'focus', targetKey: first.key } : null;
    }
    case 'End': {
      const last = items[items.length - 1];
      return last ? { type: 'focus', targetKey: last.key } : null;
    }
    case 'ArrowRight': {
      if (current.kind !== 'folder') return null;
      if (!current.isExpanded) {
        return { type: 'toggle-expand', folderId: current.id };
      }
      if (current.hasChildren && items[index + 1]) {
        return { type: 'focus', targetKey: items[index + 1].key };
      }
      return null;
    }
    case 'ArrowLeft': {
      if (current.kind === 'folder' && current.isExpanded) {
        return { type: 'toggle-expand', folderId: current.id };
      }
      if (current.parentKey) {
        return { type: 'focus', targetKey: current.parentKey };
      }
      if (options.scopedFolderId !== null) {
        return { type: 'navigate-folder', folderId: options.scopeParentFolderId };
      }
      return null;
    }
    case 'Backspace': {
      if (options.scopedFolderId !== null) {
        return { type: 'navigate-folder', folderId: options.scopeParentFolderId };
      }
      return null;
    }
    case 'Enter': {
      if (options.shiftKey && current.kind === 'folder' && !current.isVirtual) {
        return { type: 'navigate-folder', folderId: current.id };
      }
      return null;
    }
    default:
      return null;
  }
}
