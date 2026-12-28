import type { WorkspaceFile, WorkspaceFolder } from '../types/workspace';

export interface ZipArchiveResult {
  blob: Blob;
  filename: string;
  fileCount: number;
  folderCount: number;
}

const MAX_LOCAL_ARCHIVE_BYTES = 26_214_400; // 25 MiB aligned with backend Developer4Settings
const MAX_LOCAL_FILE_COUNT = 1000;
const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/g;
const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  ...Array.from({ length: 9 }, (_, idx) => `COM${idx + 1}`),
  ...Array.from({ length: 9 }, (_, idx) => `LPT${idx + 1}`),
]);

const textEncoder = new TextEncoder();

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeAndDate(timestampMs: number): { dosTime: number; dosDate: number } {
  const date = new Date(Number.isFinite(timestampMs) ? timestampMs : Date.now());
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

export function sanitizeArchiveName(rawName: string, fallback = 'project'): string {
  const base = rawName
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.replace(CONTROL_CHAR_REGEX, '')
    .replace(/["<>:|?*]/g, '_')
    .trim();

  if (!base || base === '.' || base === '..') {
    return fallback;
  }
  const stem = base.split('.', 1)[0].toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(stem)) {
    return fallback;
  }
  return base.slice(0, 120);
}

function normalizeRelativeZipPath(rawPath: string): string {
  const cleaned = rawPath.trim().replace(/\\/g, '/');
  if (!cleaned || cleaned.startsWith('/') || cleaned.endsWith('/')) {
    throw new Error(`Invalid archive path "${rawPath}".`);
  }
  const segments = cleaned.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || CONTROL_CHAR_REGEX.test(segment)) {
      throw new Error(`Unsafe archive path segment in "${rawPath}".`);
    }
    CONTROL_CHAR_REGEX.lastIndex = 0;
  }
  return segments.join('/');
}

function stripFolderPrefix(relPath: string, prefix: string | null): string {
  if (!prefix) return relPath;
  if (relPath === prefix) return '';
  if (relPath.startsWith(`${prefix}/`)) {
    return relPath.slice(prefix.length + 1);
  }
  return relPath;
}

function collectSubtreeFolderIds(
  folders: ReadonlyArray<WorkspaceFolder>,
  rootFolderId: string
): Set<string> {
  const childrenByParent = new Map<string | null, string[]>();
  for (const folder of folders) {
    const key = folder.parentFolderId ?? null;
    const list = childrenByParent.get(key) ?? [];
    list.push(folder.id);
    childrenByParent.set(key, list);
  }

  const subtree = new Set<string>();
  const stack = [rootFolderId];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || subtree.has(current)) continue;
    subtree.add(current);
    const children = childrenByParent.get(current);
    if (children) {
      stack.push(...children);
    }
  }
  return subtree;
}

interface InternalZipEntry {
  nameBytes: Uint8Array;
  dataBytes: Uint8Array;
  crc: number;
  dosTime: number;
  dosDate: number;
  isDirectory: boolean;
}

function encodeStoredZipBytes(entries: ReadonlyArray<InternalZipEntry>): Uint8Array<ArrayBuffer> {
  let offset = 0;
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];

  for (const entry of entries) {
    const nameLen = entry.nameBytes.length;
    const dataLen = entry.dataBytes.length;
    const flags = 0x0800; // UTF-8 filenames

    const localHeader = new Uint8Array(30 + nameLen);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true); // Version needed to extract (2.0)
    localView.setUint16(6, flags, true);
    localView.setUint16(8, 0, true); // Compression: STORE
    localView.setUint16(10, entry.dosTime, true);
    localView.setUint16(12, entry.dosDate, true);
    localView.setUint32(14, entry.crc, true);
    localView.setUint32(18, dataLen, true);
    localView.setUint32(22, dataLen, true);
    localView.setUint16(26, nameLen, true);
    localView.setUint16(28, 0, true);
    localHeader.set(entry.nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameLen);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true); // Version made by
    centralView.setUint16(6, 20, true); // Version needed
    centralView.setUint16(8, flags, true);
    centralView.setUint16(10, 0, true); // Compression: STORE
    centralView.setUint16(12, entry.dosTime, true);
    centralView.setUint16(14, entry.dosDate, true);
    centralView.setUint32(16, entry.crc, true);
    centralView.setUint32(20, dataLen, true);
    centralView.setUint32(24, dataLen, true);
    centralView.setUint16(28, nameLen, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, entry.isDirectory ? 0x10 : 0, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(entry.nameBytes, 46);

    localParts.push(localHeader, entry.dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataLen;
  }

  let centralSize = 0;
  for (const part of centralParts) {
    centralSize += part.length;
  }

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);
  eocdView.setUint16(20, 0, true);

  const output = new Uint8Array(new ArrayBuffer(offset + centralSize + 22));
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(eocd, cursor);
  return output;
}

function normalizeFolderId(folderId: string | number | null | undefined): string | null {
  if (folderId === null || folderId === undefined) return null;
  if (typeof folderId === 'number') {
    return Number.isFinite(folderId) ? String(folderId) : null;
  }
  const trimmed = folderId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Builds a valid ZIP archive blob from workspace files and folders while preserving
 * nested directory structure and empty folders. Used strictly for local workspaces.
 */
export function createStoredZipBlob(options: {
  rootName: string;
  files: ReadonlyArray<WorkspaceFile>;
  folders: ReadonlyArray<WorkspaceFolder>;
  scopedFolderId?: string | null;
}): ZipArchiveResult {
  const realFolders = options.folders.filter((f) => !f.id.startsWith('vfolder:'));
  let targetFolders = realFolders;
  let targetFiles = options.files;
  let stripPrefix: string | null = null;
  let rawRoot = options.rootName;

  if (options.scopedFolderId) {
    const targetFolder = realFolders.find((f) => f.id === options.scopedFolderId);
    if (!targetFolder) {
      throw new Error('Selected folder was not found in this workspace.');
    }
    const subtreeIds = collectSubtreeFolderIds(realFolders, targetFolder.id);
    targetFolders = realFolders.filter((f) => subtreeIds.has(f.id));
    targetFiles = options.files.filter((file) => {
      const normalizedFolderId = normalizeFolderId(file.folderId);
      return Boolean(normalizedFolderId && subtreeIds.has(normalizedFolderId));
    });
    stripPrefix = targetFolder.path;
    rawRoot = targetFolder.name;
  }

  if (targetFiles.length > MAX_LOCAL_FILE_COUNT) {
    throw new Error(`Export exceeds maximum file count of ${MAX_LOCAL_FILE_COUNT}.`);
  }

  const archiveRoot = sanitizeArchiveName(rawRoot, options.scopedFolderId ? 'folder' : 'project');
  const folderById = new Map(realFolders.map((f) => [f.id, f]));
  const entries: InternalZipEntry[] = [];
  const writtenPaths = new Set<string>();
  let totalBytes = 0;

  for (const folder of [...targetFolders].sort((a, b) => a.path.localeCompare(b.path))) {
    const relFolder = stripFolderPrefix(normalizeRelativeZipPath(folder.path), stripPrefix);
    const dirPath = relFolder ? `${archiveRoot}/${relFolder}/` : `${archiveRoot}/`;
    if (writtenPaths.has(dirPath)) continue;
    writtenPaths.add(dirPath);
    const { dosTime, dosDate } = toDosTimeAndDate(folder.updatedAt || folder.createdAt);
    entries.push({
      nameBytes: textEncoder.encode(dirPath),
      dataBytes: new Uint8Array(0),
      crc: 0,
      dosTime,
      dosDate,
      isDirectory: true,
    });
  }

  for (const file of [...targetFiles].sort((a, b) =>
    (a.filePath || a.name).localeCompare(b.filePath || b.name)
  )) {
    let rawRel = file.filePath?.trim();
    if (!rawRel) {
      const normalizedFolderId = normalizeFolderId(file.folderId);
      const parent = normalizedFolderId ? folderById.get(normalizedFolderId) : undefined;
      rawRel = parent ? `${parent.path}/${file.name}` : file.name;
    }
    const normalizedRel = normalizeRelativeZipPath(rawRel);
    const stripped = stripFolderPrefix(normalizedRel, stripPrefix) || normalizeRelativeZipPath(file.name);
    const fullPath = `${archiveRoot}/${stripped}`;
    if (writtenPaths.has(fullPath)) continue;
    writtenPaths.add(fullPath);

    const dataBytes = textEncoder.encode(file.content ?? '');
    totalBytes += dataBytes.length;
    if (totalBytes > MAX_LOCAL_ARCHIVE_BYTES) {
      throw new Error(`Export exceeds maximum archive size of ${MAX_LOCAL_ARCHIVE_BYTES} bytes.`);
    }

    const { dosTime, dosDate } = toDosTimeAndDate(file.updatedAt || file.createdAt);
    entries.push({
      nameBytes: textEncoder.encode(fullPath),
      dataBytes,
      crc: crc32(dataBytes),
      dosTime,
      dosDate,
      isDirectory: false,
    });
  }

  const zipBytes = encodeStoredZipBytes(entries);
  return {
    blob: new Blob([zipBytes], { type: 'application/zip' }),
    filename: `${archiveRoot}.zip`,
    fileCount: targetFiles.length,
    folderCount: targetFolders.length,
  };
}

/**
 * Triggers an anchor download in the browser for any generated or fetched Blob.
 */
export function triggerBrowserDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('Browser download APIs are unavailable in this environment.');
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
