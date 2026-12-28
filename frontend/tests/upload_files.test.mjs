import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');

function createStorageStub() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

function makeJsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

let viteServer;
let clientMod;
let fileUploadMod;
let folderTreeMod;
let workspaceServiceMod;
let LanguageExplorer;
let UploadFilesForm;

before(async () => {
  process.env.VITE_API_BASE_URL = 'http://localhost:8000';

  const localStorage = createStorageStub();
  const sessionStorage = createStorageStub();
  globalThis.window = {
    localStorage,
    sessionStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/' },
  };
  globalThis.localStorage = localStorage;
  globalThis.sessionStorage = sessionStorage;

  viteServer = await createServer({
    root: frontendRoot,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'lucide-react'],
    },
    appType: 'custom',
  });

  clientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  fileUploadMod = await viteServer.ssrLoadModule('/src/utils/fileUpload.ts');
  folderTreeMod = await viteServer.ssrLoadModule('/src/utils/folderTree.ts');
  workspaceServiceMod = await viteServer.ssrLoadModule('/src/services/workspaceService.ts');
  LanguageExplorer = (
    await viteServer.ssrLoadModule('/src/components/workspace/LanguageExplorer.tsx')
  ).default;
  UploadFilesForm = (
    await viteServer.ssrLoadModule('/src/components/workspace/WorkspaceModals.tsx')
  ).UploadFilesForm;
});

beforeEach(() => {
  globalThis.window.localStorage.clear();
  globalThis.window.sessionStorage.clear();
  clientMod.setAccessTokenProvider(null);
  clientMod.setUnauthorizedRefreshHandler(null);
});

after(async () => {
  await viteServer?.close();
});

test('1, 2 & 3. Single-file and multi-file uploads to root & nested folders persist via POST /projects/{id}/files with progress and tree expansion', async () => {
  const { workspaceService } = workspaceServiceMod;
  const { expandFolderAndAncestors, resolveFolderPaths } = folderTreeMod;

  clientMod.setAccessTokenProvider(() => 'token-valid');
  const folders = resolveFolderPaths([
    { id: '10', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '12', name: 'utils', parentFolderId: '10', createdAt: 1, updatedAt: 1 },
  ]);

  const recordedPosts = [];
  let nextId = 100;
  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (method === 'POST' && url === 'http://localhost:8000/projects/15/files') {
      recordedPosts.push(body);
      nextId += 1;
      const prefix = body.folder_id === 12 ? 'src/utils/' : '';
      return makeJsonResponse(201, {
        id: nextId,
        name: body.name,
        file_path: `${prefix}${body.name}`,
        folder_id: body.folder_id ?? null,
        language: body.language,
        content: body.content,
        created_at: '2026-12-25T04:00:00Z',
        updated_at: '2026-12-25T04:00:00Z',
      });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  // Single-file upload to root
  const singleRes = await workspaceService.uploadRemoteFiles('15', {
    files: [{ name: 'README.md', languageId: 'html', content: '# Demo\n' }],
    folderId: null,
  });
  assert.equal(singleRes.failed.length, 0);
  assert.equal(singleRes.uploaded.length, 1);
  assert.equal(recordedPosts[0].file_path, 'README.md');
  assert.equal('folder_id' in recordedPosts[0], false);

  // Multi-file upload into nested folder ('12' = src/utils/) with progress tracking
  const progressEvents = [];
  const multiRes = await workspaceService.uploadRemoteFiles(
    '15',
    {
      files: [
        { name: 'math.py', languageId: 'python', content: 'def add(a, b): return a + b\n' },
        { name: 'str.py', languageId: 'python', content: 'def upper(s): return s.upper()\n' },
      ],
      folderId: '12',
    },
    (p) => progressEvents.push(p)
  );
  assert.equal(multiRes.failed.length, 0);
  assert.equal(multiRes.uploaded.length, 2);
  assert.deepEqual(
    progressEvents.map((p) => [p.completed, p.total, p.currentFileName]),
    [
      [0, 2, 'math.py'],
      [1, 2, 'str.py'],
      [2, 2, ''],
    ]
  );
  assert.equal(recordedPosts[1].folder_id, 12);
  assert.equal(recordedPosts[2].folder_id, 12);
  assert.equal(multiRes.uploaded[0].filePath, 'src/utils/math.py');
  assert.deepEqual(expandFolderAndAncestors(folders, [], '12'), ['10', '12']);
});

test('4, 5 & 6. Validation rejects invalid file types, oversized/binary files, unsafe names, and destination/batch duplicates', () => {
  const {
    MAX_UPLOAD_FILE_BYTES,
    decodeUtf8UploadBytes,
    resolveUploadLanguageId,
    validateUploadCandidate,
  } = fileUploadMod;
  const { resolveFolderPaths } = folderTreeMod;

  const folders = resolveFolderPaths([
    { id: '1', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '2', name: 'tests', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: 'vfolder:virt', name: 'virt', parentFolderId: null, createdAt: 1, updatedAt: 1 },
  ]);
  const existingFiles = [
    { id: '10', name: 'main.py', folderId: null, filePath: 'main.py' },
    { id: '11', name: 'helper.py', folderId: '1', filePath: 'src/helper.py' },
  ];

  // Unsupported extensions
  for (const badFile of ['payload.exe', 'diagram.png', 'spec.pdf', 'archive.zip']) {
    const err = validateUploadCandidate(
      { name: badFile, content: 'abc', sizeBytes: 3 },
      null,
      folders,
      existingFiles
    );
    assert.match(err, /Unsupported file type/);
  }

  // Supported extensions map to expected LanguageId
  assert.equal(resolveUploadLanguageId('index.ts', 'cpp'), 'javascript');
  assert.equal(resolveUploadLanguageId('server.go', 'cpp'), 'go');
  assert.equal(resolveUploadLanguageId('notes.txt', 'python'), 'python');

  // Oversized file (> 1 MiB)
  const overErr = validateUploadCandidate(
    { name: 'big.py', sizeBytes: MAX_UPLOAD_FILE_BYTES + 1, content: 'x' },
    null,
    folders,
    existingFiles
  );
  assert.match(overErr, /exceeds the 1 MB/);
  assert.throws(
    () => decodeUtf8UploadBytes(new Uint8Array(MAX_UPLOAD_FILE_BYTES + 1), 'big.py'),
    /exceeds the 1 MB/
  );

  // Null bytes / invalid UTF-8 binary bytes rejected
  assert.throws(
    () => decodeUtf8UploadBytes(new Uint8Array([0x61, 0x00, 0x62]), 'bin.txt'),
    /binary/
  );
  assert.throws(
    () => decodeUtf8UploadBytes(new Uint8Array([0xff, 0xfe, 0x00]), 'corrupt.py'),
    /binary|UTF-8/
  );

  // Traversal & Windows reserved names rejected
  assert.match(
    validateUploadCandidate({ name: '../evil.py', content: 'x' }, null, folders, existingFiles),
    /path separators/
  );
  assert.match(
    validateUploadCandidate({ name: 'CON.py', content: 'x' }, null, folders, existingFiles),
    /reserved system name/
  );
  assert.match(
    validateUploadCandidate({ name: 'file.py', content: 'x' }, 'vfolder:virt', folders, existingFiles),
    /virtual path segment/
  );

  // Duplicate filename in destination folder or batch rejected, allowed in different folder
  assert.match(
    validateUploadCandidate({ name: 'main.py', content: 'print(1)' }, null, folders, existingFiles),
    /already exists in the destination/
  );
  assert.match(
    validateUploadCandidate({ name: 'helper.py', content: 'print(1)' }, '1', folders, existingFiles),
    /already exists in the destination/
  );
  assert.equal(
    validateUploadCandidate({ name: 'helper.py', content: 'print(1)' }, '2', folders, existingFiles),
    null
  );
  const seen = new Set(['dup.py']);
  assert.match(
    validateUploadCandidate({ name: 'dup.py', content: 'print(1)' }, '2', folders, existingFiles, seen),
    /Duplicate file "dup\.py"/
  );
});

test('7, 8 & 9. Partial conflict (409), unauthorized (401/403) short-circuit, network errors, and backend tree refresh', async () => {
  const { workspaceService } = workspaceServiceMod;
  const { resolveFolderPaths } = folderTreeMod;
  clientMod.setAccessTokenProvider(() => 'token-valid');

  // Partial batch: file 1 succeeds (201), file 2 hits 409 Conflict -> file 1 persisted, file 2 failed cleanly
  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : null;
    if (method === 'POST' && url === 'http://localhost:8000/projects/15/files') {
      if (body.name === 'conflict.py') {
        return makeJsonResponse(409, { detail: 'A file already exists at this path in the project.' });
      }
      return makeJsonResponse(201, {
        id: 201,
        name: body.name,
        file_path: `src/${body.name}`,
        folder_id: body.folder_id,
        language: body.language,
        content: body.content,
        created_at: '2026-12-25T04:05:00Z',
        updated_at: '2026-12-25T04:05:00Z',
      });
    }
    if (method === 'GET' && url === 'http://localhost:8000/projects/15/files') {
      return makeJsonResponse(200, [
        {
          id: 201,
          name: 'fresh.py',
          file_path: 'src/fresh.py',
          folder_id: 10,
          language: 'python',
          created_at: '2026-12-25T04:05:00Z',
          updated_at: '2026-12-25T04:05:00Z',
        },
      ]);
    }
    if (method === 'GET' && url === 'http://localhost:8000/projects/15/folders') {
      return makeJsonResponse(200, [
        {
          id: 10,
          name: 'src',
          project_id: 15,
          parent_folder_id: null,
          created_at: '2026-12-25T04:00:00Z',
          updated_at: '2026-12-25T04:00:00Z',
        },
      ]);
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const partial = await workspaceService.uploadRemoteFiles('15', {
    files: [
      { name: 'fresh.py', languageId: 'python', content: 'print("fresh")' },
      { name: 'conflict.py', languageId: 'python', content: 'print("dup")' },
    ],
    folderId: '10',
  });
  assert.equal(partial.uploaded.length, 1);
  assert.equal(partial.failed.length, 1);
  assert.match(partial.failed[0].error, /already exists/);

  const [summaries, refreshedFolders] = await Promise.all([
    workspaceService.listRemoteFileSummaries('15'),
    workspaceService.loadRemoteFolders('15'),
  ]);
  assert.equal(summaries[0].file_path, 'src/fresh.py');
  assert.deepEqual(
    resolveFolderPaths(refreshedFolders).map((f) => f.path),
    ['src']
  );

  // 403 Forbidden stops batch after first HTTP failure without sending subsequent files
  let postAttempts = 0;
  globalThis.fetch = async () => {
    postAttempts += 1;
    return makeJsonResponse(403, { detail: 'You do not have permission to upload to this project.' });
  };
  const forbidden = await workspaceService.uploadRemoteFiles('15', {
    files: [
      { name: 'one.py', languageId: 'python', content: 'print(1)' },
      { name: 'two.py', languageId: 'python', content: 'print(2)' },
    ],
    folderId: null,
  });
  assert.equal(postAttempts, 1);
  assert.equal(forbidden.uploaded.length, 0);
  assert.equal(forbidden.failed.length, 2);
  assert.match(forbidden.failed[0].error, /permission/);

  // Network error fails cleanly with no mock upload created
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const netErr = await workspaceService.uploadRemoteFiles('15', {
    files: [{ name: 'one.py', languageId: 'python', content: 'print(1)' }],
    folderId: null,
  });
  assert.equal(netErr.uploaded.length, 0);
  assert.match(netErr.failed[0].error, /Unable to reach the server/);
});

test('10. Explorer upload trigger, UploadFilesForm SSR rendering, and D1-E3 / D1-G2 / D1-G5 / D1-G7 regressions', () => {
  const { resolveFolderPaths } = folderTreeMod;
  const folders = resolveFolderPaths([
    { id: '1', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
  ]);
  const files = [
    {
      id: '11',
      name: 'main.py',
      filePath: 'src/main.py',
      folderId: '1',
      languageId: 'python',
      content: 'print(1)',
      savedContent: 'print(1)',
      compilerVersion: 'Python 3.13',
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const backendFolders = [
    {
      id: 1,
      name: 'src',
      project_id: 10,
      parent_folder_id: null,
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
    },
  ];
  const backendFiles = [
    {
      ...files[0],
      folderId: 1,
    },
  ];

  const explorerHtml = renderToStaticMarkup(
    React.createElement(LanguageExplorer, {
      selectedLanguageId: 'python',
      isBackendProjectMode: true,
      files: backendFiles,
      folders: backendFolders,
      selectedFolderId: 1,
      expandedFolderIds: new Set([1]),
      activeFileId: '11',
      onSelectLanguage: () => {},
      onSelectFile: () => {},
      onRenameFile: () => {},
      onMoveFile: () => {},
      onDeleteFile: () => {},
      onNewFile: () => {},
      onNewFolder: () => {},
      onUploadFiles: () => {},
      onExportProjectZip: () => {},
      onExportFolderZip: () => {},
      onToggleFolder: () => {},
    })
  );

  assert.match(explorerHtml, /aria-label="Upload Files"/);
  assert.match(explorerHtml, /aria-label="Download Project ZIP"/);
  assert.match(explorerHtml, /aria-label="New Folder"/);
  assert.match(explorerHtml, /aria-label="Move main\.py"/);

  const uploadFormHtml = renderToStaticMarkup(
    React.createElement(UploadFilesForm, {
      folders,
      files,
      defaultFolderId: '1',
      defaultLanguageId: 'python',
      isRemoteMode: true,
      onClose: () => {},
      onUpload: async () => ({ uploaded: [], failed: [] }),
    })
  );

  assert.match(uploadFormHtml, /Destination Folder/);
  assert.match(uploadFormHtml, /src\//);
  assert.match(uploadFormHtml, /Click to browse or drag &amp; drop files/);
  assert.match(uploadFormHtml, /1 MB each/);
  assert.match(uploadFormHtml, /Persists to backend project/);
  assert.match(uploadFormHtml, /Upload Files/);
});
