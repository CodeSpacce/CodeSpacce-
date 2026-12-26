import type { LanguageId, WorkspaceFile, WorkspaceFolder } from '../types/workspace';
import { resolveMovedFileTargetPath } from './folderTree';
import { inferLanguageFromFileName } from './languages';

export const MAX_UPLOAD_FILE_BYTES = 1_048_576; // 1 MiB matching backend Developer4Settings
export const MAX_UPLOAD_BATCH_FILES = 50;

export const SUPPORTED_UPLOAD_EXTENSIONS = [
  '.c',
  '.h',
  '.cpp',
  '.cc',
  '.cxx',
  '.hpp',
  '.py',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.java',
  '.php',
  '.rb',
  '.go',
  '.txt',
  '.md',
  '.json',
  '.yml',
  '.yaml',
  '.sh',
] as const;

export const UPLOAD_ACCEPT_ATTR = SUPPORTED_UPLOAD_EXTENSIONS.join(',');

const CONTROL_CHAR_REGEX = /[\x00-\x1f\x7f]/;
const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`),
]);

const textEncoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

export interface UploadFilePayload {
  name: string;
  content: string;
  sizeBytes: number;
  languageId?: LanguageId;
}

export interface UploadBatchProgress {
  completed: number;
  total: number;
  currentFileName: string;
}

export interface UploadFailedItem {
  name: string;
  error: string;
}

export interface UploadFilesBatchResult {
  uploaded: WorkspaceFile[];
  failed: UploadFailedItem[];
  error?: string;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(kb / 1024).toFixed(2).replace(/\.00$/, '')} MB`;
}

/**
 * Validates an uploaded single filename against traversal, separators,
 * control characters, length limits, and Windows reserved device names.
 */
export function validateUploadFilename(rawName: string): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return 'File name cannot be blank.';
  }
  if (trimmed.length > 255) {
    return 'File name must be 255 characters or fewer.';
  }
  if (CONTROL_CHAR_REGEX.test(trimmed) || trimmed.includes('/') || trimmed.includes('\\')) {
    return 'File name cannot contain path separators or control characters.';
  }
  if (trimmed === '.' || trimmed === '..') {
    return "File name cannot be '.' or '..'.";
  }
  const stem = trimmed.split('.', 1)[0].toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(stem)) {
    return `File name uses a reserved system name '${trimmed}'.`;
  }
  return null;
}

export function isSupportedUploadExtension(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  return SUPPORTED_UPLOAD_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function resolveUploadLanguageId(
  fileName: string,
  fallbackLanguageId: LanguageId
): LanguageId {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) {
    return 'javascript';
  }
  return inferLanguageFromFileName(fileName) ?? fallbackLanguageId;
}

export function decodeUtf8UploadBytes(bytes: Uint8Array, fileName: string): string {
  if (bytes.byteLength > MAX_UPLOAD_FILE_BYTES) {
    throw new Error(
      `"${fileName}" (${formatByteSize(bytes.byteLength)}) exceeds the 1 MB (${MAX_UPLOAD_FILE_BYTES.toLocaleString()} bytes) limit.`
    );
  }
  if (bytes.includes(0)) {
    throw new Error(`"${fileName}" appears to be binary (null bytes detected).`);
  }
  try {
    return utf8Decoder.decode(bytes);
  } catch {
    throw new Error(`"${fileName}" must be valid UTF-8 text.`);
  }
}

export async function readBrowserFileForUpload(file: File): Promise<UploadFilePayload> {
  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    throw new Error(
      `"${file.name}" (${formatByteSize(file.size)}) exceeds the 1 MB (${MAX_UPLOAD_FILE_BYTES.toLocaleString()} bytes) limit.`
    );
  }

  let buffer: ArrayBuffer;
  if (typeof file.arrayBuffer === 'function') {
    buffer = await file.arrayBuffer();
  } else {
    buffer = await new Response(file).arrayBuffer();
  }

  const content = decodeUtf8UploadBytes(new Uint8Array(buffer), file.name);
  return {
    name: file.name.trim(),
    content,
    sizeBytes: buffer.byteLength,
  };
}

/**
 * Validates one candidate upload item against destination folder existence,
 * filename security, supported extension, UTF-8 size/content, and duplicates.
 */
export function validateUploadCandidate(
  candidate: {
    name: string;
    sizeBytes?: number;
    content?: string;
    languageId?: LanguageId;
  },
  targetFolderId: string | null,
  folders: ReadonlyArray<WorkspaceFolder>,
  existingFiles: ReadonlyArray<Pick<WorkspaceFile, 'id' | 'name' | 'folderId' | 'filePath'>>,
  batchSeenNames?: ReadonlySet<string>
): string | null {
  if (targetFolderId && targetFolderId.startsWith('vfolder:')) {
    return 'Cannot upload files into a virtual path segment. Create a workspace folder first.';
  }

  const realFolders = folders.filter((f) => !f.id.startsWith('vfolder:'));
  const normalizedTargetId = targetFolderId ?? null;
  if (
    normalizedTargetId !== null &&
    !realFolders.some((folder) => folder.id === normalizedTargetId)
  ) {
    return 'Selected destination folder does not exist.';
  }

  const nameError = validateUploadFilename(candidate.name);
  if (nameError) {
    return nameError;
  }

  const trimmedName = candidate.name.trim();
  if (!isSupportedUploadExtension(trimmedName)) {
    return `Unsupported file type for "${trimmedName}". Upload source or text files (${SUPPORTED_UPLOAD_EXTENSIONS.slice(0, 8).join(', ')}, ...).`;
  }

  const targetPath = resolveMovedFileTargetPath(trimmedName, normalizedTargetId, realFolders);
  if (targetPath.length > 1024) {
    return 'Resulting file path must be 1024 characters or fewer.';
  }

  const computedBytes =
    candidate.sizeBytes ??
    (candidate.content !== undefined ? textEncoder.encode(candidate.content).byteLength : 0);
  if (computedBytes > MAX_UPLOAD_FILE_BYTES) {
    return `"${trimmedName}" exceeds the 1 MB (${MAX_UPLOAD_FILE_BYTES.toLocaleString()} bytes) limit.`;
  }

  if (candidate.content !== undefined && candidate.content.includes('\0')) {
    return `"${trimmedName}" appears to be binary (null bytes detected).`;
  }

  const duplicateExisting = existingFiles.some(
    (existing) =>
      ((existing.folderId ?? null) === normalizedTargetId && existing.name === trimmedName) ||
      (existing.filePath !== undefined && existing.filePath === targetPath)
  );
  if (duplicateExisting) {
    return `A file named "${trimmedName}" already exists in the destination location.`;
  }

  if (batchSeenNames && batchSeenNames.has(trimmedName)) {
    return `Duplicate file "${trimmedName}" selected in this upload batch.`;
  }

  return null;
}
