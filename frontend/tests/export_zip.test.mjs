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

/**
 * Minimal PKZIP STORE parser to independently verify local headers, central
 * directory records, EOCD metadata, and UTF-8 contents in tests.
 */
function parseStoredZipBuffer(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const decoder = new TextDecoder('utf-8');
  assert.ok(buffer.byteLength >= 22, 'ZIP archive must be at least 22 bytes (EOCD)');

  let eocdOffset = -1;
  for (let i = buffer.byteLength - 22; i >= 0; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'EOCD signature PK\\x05\\x06 missing');

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  const entries = [];

  let cursor = centralOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    assert.equal(view.getUint32(cursor, true), 0x02014b50, 'Central header signature mismatch');
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(buffer.subarray(cursor + 46, cursor + 46 + nameLen));

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, 'Local header signature mismatch');
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataBytes = buffer.subarray(dataStart, dataStart + compressedSize);
    assert.equal(dataBytes.byteLength, uncompressedSize);

    entries.push({
      name,
      content: decoder.decode(dataBytes),
      isDirectory: name.endsWith('/'),
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

let viteServer;
let clientMod;
let zipMod;
let folderTreeMod;
let workspaceServiceMod;
let LanguageExplorer;
let ProjectCard;
let ProjectListRow;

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
  zipMod = await viteServer.ssrLoadModule('/src/utils/zipArchive.ts');
  folderTreeMod = await viteServer.ssrLoadModule('/src/utils/folderTree.ts');
  workspaceServiceMod = await viteServer.ssrLoadModule('/src/services/workspaceService.ts');
  LanguageExplorer = (
    await viteServer.ssrLoadModule('/src/components/workspace/LanguageExplorer.tsx')
  ).default;
  const projectViewsMod = await viteServer.ssrLoadModule('/src/components/dashboard/ProjectViews.tsx');
  ProjectCard = projectViewsMod.ProjectCard;
  ProjectListRow = projectViewsMod.ProjectListRow;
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

test('1 & 2. Remote ZIP export calls /projects/{id}/export & /folders/{id}/export with Bearer auth, 401 refresh, and safe Content-Disposition filename', async () => {
  const { workspaceService } = workspaceServiceMod;
  const { createStoredZipBlob } = zipMod;

  const sampleZip = createStoredZipBlob({
    rootName: 'My App',
    folders: [
      { id: '1', name: 'src', parentFolderId: null, path: 'src', createdAt: 1, updatedAt: 1 },
    ],
    files: [
      {
        id: '10',
        name: 'main.py',
        filePath: 'src/main.py',
        folderId: '1',
        languageId: 'python',
        content: 'print("hello zip")',
        savedContent: 'print("hello zip")',
        compilerVersion: 'Python 3.13',
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });
  const sampleBytes = new Uint8Array(await sampleZip.blob.arrayBuffer());

  let token = 'expired-token';
  clientMod.setAccessTokenProvider(() => token);
  clientMod.setUnauthorizedRefreshHandler(async () => {
    token = 'fresh-token';
    return token;
  });

  const seenRequests = [];
  globalThis.fetch = async (url, init = {}) => {
    const headers = new Headers(init.headers);
    const auth = headers.get('Authorization');
    seenRequests.push({ url: String(url), auth, method: init.method ?? 'GET' });

    if (String(url) === 'http://localhost:8000/projects/12/export') {
      if (auth === 'Bearer expired-token') {
        return makeJsonResponse(401, { detail: 'Token expired.' });
      }
      return new Response(sampleBytes, {
        status: 200,
        headers: {
          'content-type': 'application/zip',
          'content-disposition': 'attachment; filename="My Cloud Project.zip"',
        },
      });
    }

    if (String(url) === 'http://localhost:8000/projects/12/folders/5/export') {
      return new Response(sampleBytes, {
        status: 200,
        headers: {
          'content-type': 'application/zip',
          'content-disposition': "attachment; filename*=UTF-8''nested%20src.zip",
        },
      });
    }

    throw new Error(`Unexpected fetch: ${url}`);
  };

  const projResult = await workspaceService.exportRemoteProjectZip('12', 'Fallback Name');
  assert.equal(seenRequests.length, 2);
  assert.equal(seenRequests[0].auth, 'Bearer expired-token');
  assert.equal(seenRequests[1].auth, 'Bearer fresh-token');
  assert.equal(projResult.filename, 'My Cloud Project.zip');
  assert.equal(projResult.blob.size, sampleBytes.byteLength);

  const folderResult = await workspaceService.exportRemoteFolderZip('12', '5', 'src');
  assert.equal(folderResult.filename, 'nested src.zip');
  assert.equal(folderResult.blob.size, sampleBytes.byteLength);

  // Path traversal or quotes in Content-Disposition are stripped safely
  assert.equal(
    clientMod.parseContentDispositionFilename('attachment; filename="../../evil\\dir.zip"', 'safe.zip'),
    'dir.zip'
  );
  assert.equal(
    clientMod.parseContentDispositionFilename('attachment; filename=".."', 'safe.zip'),
    'safe.zip'
  );
});

test('3, 4 & 5. ZIP archive builder preserves nested hierarchy, empty folders, empty projects, folder subtree scope, and rejects traversal', async () => {
  const { createStoredZipBlob, sanitizeArchiveName } = zipMod;
  const { resolveFolderPaths } = folderTreeMod;

  const folders = resolveFolderPaths([
    { id: '1', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '2', name: 'utils', parentFolderId: '1', createdAt: 1, updatedAt: 1 },
    { id: '3', name: 'empty_dir', parentFolderId: null, createdAt: 1, updatedAt: 1 },
  ]);
  const files = [
    {
      id: '10',
      name: 'README.md',
      filePath: 'README.md',
      folderId: null,
      languageId: 'html',
      content: '# CodeSpacce\n',
      savedContent: '# CodeSpacce\n',
      compilerVersion: 'HTML5',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: '11',
      name: 'helpers.py',
      filePath: 'src/utils/helpers.py',
      folderId: '2',
      languageId: 'python',
      content: 'def sum_two(a, b): return a + b\n',
      savedContent: 'def sum_two(a, b): return a + b\n',
      compilerVersion: 'Python 3.13',
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  // Full project ZIP with nested files + empty folder
  const projectZip = createStoredZipBlob({
    rootName: 'My/Unsafe:Proj',
    files,
    folders,
  });
  assert.equal(projectZip.filename, 'Unsafe_Proj.zip');
  assert.equal(projectZip.fileCount, 2);
  assert.equal(projectZip.folderCount, 3);
  const parsedProject = parseStoredZipBuffer(
    new Uint8Array(await projectZip.blob.arrayBuffer())
  );
  assert.deepEqual(
    parsedProject.map((e) => [e.name, e.content]),
    [
      ['Unsafe_Proj/empty_dir/', ''],
      ['Unsafe_Proj/src/', ''],
      ['Unsafe_Proj/src/utils/', ''],
      ['Unsafe_Proj/README.md', '# CodeSpacce\n'],
      ['Unsafe_Proj/src/utils/helpers.py', 'def sum_two(a, b): return a + b\n'],
    ]
  );

  // Scoped folder ZIP omits sibling/root files and strips prefix
  const scopedZip = createStoredZipBlob({
    rootName: 'IgnoredRoot',
    files,
    folders,
    scopedFolderId: '1',
  });
  assert.equal(scopedZip.filename, 'src.zip');
  const parsedScoped = parseStoredZipBuffer(
    new Uint8Array(await scopedZip.blob.arrayBuffer())
  );
  assert.deepEqual(
    parsedScoped.map((e) => e.name),
    ['src/', 'src/utils/', 'src/utils/helpers.py']
  );

  // Empty project exports valid 22-byte EOCD empty ZIP
  const emptyZip = createStoredZipBlob({
    rootName: 'Empty Project',
    files: [],
    folders: [],
  });
  assert.equal(emptyZip.filename, 'Empty Project.zip');
  assert.equal(emptyZip.blob.size, 22);
  assert.deepEqual(parseStoredZipBuffer(new Uint8Array(await emptyZip.blob.arrayBuffer())), []);

  // Rejects path traversal and missing folder scope
  assert.throws(
    () =>
      createStoredZipBlob({
        rootName: 'Proj',
        folders: [],
        files: [{ ...files[0], filePath: '../../etc/passwd' }],
      }),
    /Unsafe archive path/
  );
  assert.throws(
    () =>
      createStoredZipBlob({
        rootName: 'Proj',
        folders,
        files,
        scopedFolderId: '9999',
      }),
    /not found/
  );
  assert.equal(sanitizeArchiveName('COM1.txt', 'fallback'), 'fallback');
});

test('6 & 7. API authorization errors (401/403/404/413/503), corrupt/HTML responses, and local Dashboard ZIP export', async () => {
  const { workspaceService } = workspaceServiceMod;
  clientMod.setAccessTokenProvider(() => 'token-valid');

  const apiErrors = [
    { status: 401, detail: 'Not authenticated.' },
    { status: 403, detail: 'You do not have permission to access this project.' },
    { status: 404, detail: 'Project or folder not found.' },
    { status: 413, detail: 'Export exceeds maximum archive size.' },
    { status: 503, detail: 'Database unavailable.' },
  ];

  for (const errCase of apiErrors) {
    globalThis.fetch = async () => makeJsonResponse(errCase.status, { detail: errCase.detail });
    await assert.rejects(
      () => workspaceService.exportRemoteProjectZip('12', 'Demo'),
      (err) => err.status === errCase.status && err.message.includes(errCase.detail)
    );
  }

  // Rejects HTML error/proxy page or empty/truncated ZIP even if HTTP 200
  globalThis.fetch = async () =>
    new Response('<html>error</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  await assert.rejects(
    () => workspaceService.exportRemoteProjectZip('12', 'Demo'),
    /invalid archive response/i
  );

  globalThis.fetch = async () =>
    new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'content-type': 'application/zip' },
    });
  await assert.rejects(
    () => workspaceService.exportRemoteProjectZip('12', 'Demo'),
    /truncated or empty/i
  );

  // Network error propagates honestly
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(
    () => workspaceService.exportRemoteProjectZip('12', 'Demo'),
    (err) => err.code === 'NETWORK_ERROR'
  );

  // Dashboard localStorage project export
  globalThis.window.localStorage.setItem(
    'codespacce-project-folders-proj-local-1',
    JSON.stringify([{ id: 'f1', name: 'lib', parentFolderId: null, path: 'lib', createdAt: 1, updatedAt: 1 }])
  );
  globalThis.window.localStorage.setItem(
    'codespacce-project-files-proj-local-1',
    JSON.stringify([
      {
        id: 'file-1',
        name: 'app.cpp',
        filePath: 'lib/app.cpp',
        folderId: 'f1',
        languageId: 'cpp',
        content: 'int main() { return 0; }',
        savedContent: 'int main() { return 0; }',
        compilerVersion: 'GCC 14',
        createdAt: 1,
        updatedAt: 1,
      },
    ])
  );
  const localExport = workspaceService.exportLocalProjectZip('proj-local-1', 'Local Demo');
  assert.equal(localExport.filename, 'Local Demo.zip');
  assert.equal(localExport.fileCount, 1);
  const localEntries = parseStoredZipBuffer(
    new Uint8Array(await localExport.blob.arrayBuffer())
  );
  assert.deepEqual(
    localEntries.map((e) => e.name),
    ['Local Demo/lib/', 'Local Demo/lib/app.cpp']
  );
});

test('8. Explorer, Dashboard project views SSR rendering, and D1-E3 / D1-G2 / D1-G5 regression', () => {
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
      expandedFolderIds: new Set([1]),
      activeFileId: '11',
      onSelectLanguage: () => {},
      onSelectFile: () => {},
      onRenameFile: () => {},
      onMoveFile: () => {},
      onDeleteFile: () => {},
      onNewFile: () => {},
      onNewFolder: () => {},
      onExportProjectZip: () => {},
      onExportFolderZip: () => {},
      onToggleFolder: () => {},
    })
  );

  assert.match(explorerHtml, /aria-label="Download Project ZIP"/);
  assert.match(explorerHtml, /aria-label="Download src as ZIP"/);
  assert.match(explorerHtml, /aria-label="Move main\.py"/);
  assert.match(explorerHtml, /aria-label="New Folder"/);

  const sampleProject = {
    id: '42',
    name: 'Cloud App',
    description: 'Backend project',
    languageId: 'python',
    updatedAt: Date.now(),
    fileCount: 2,
    source: 'backend',
  };
  const cardHtml = renderToStaticMarkup(
    React.createElement(ProjectCard, {
      project: sampleProject,
      onOpen: () => {},
      onExportZip: () => {},
      onRequestDelete: () => {},
    })
  );
  const rowHtml = renderToStaticMarkup(
    React.createElement(ProjectListRow, {
      project: sampleProject,
      onOpen: () => {},
      onExportZip: () => {},
      onRequestDelete: () => {},
    })
  );
  assert.match(cardHtml, /aria-label="Download Cloud App as ZIP"/);
  assert.match(rowHtml, /aria-label="Download Cloud App as ZIP"/);
});
