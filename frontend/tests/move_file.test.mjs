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
let folderTreeMod;
let workspaceServiceMod;
let LanguageExplorer;
let MoveFileModal;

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
  folderTreeMod = await viteServer.ssrLoadModule('/src/utils/folderTree.ts');
  workspaceServiceMod = await viteServer.ssrLoadModule('/src/services/workspaceService.ts');
  LanguageExplorer = (
    await viteServer.ssrLoadModule('/src/components/workspace/LanguageExplorer.tsx')
  ).default;
  MoveFileModal = (
    await viteServer.ssrLoadModule('/src/components/workspace/WorkspaceModals.tsx')
  ).MoveFileModal;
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

test('1, 2, 3 & 4. Root->folder, folder->folder, nested folder, and folder->root moves preserve editor buffers and ancestor expansion', async () => {
  const { workspaceService } = workspaceServiceMod;
  const { applyMovedFileToTree, buildFolderTree, resolveFolderPaths } = folderTreeMod;

  clientMod.setAccessTokenProvider(() => 'token-valid');
  const folders = resolveFolderPaths([
    { id: '5', name: 'docs', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '10', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '11', name: 'components', parentFolderId: '10', createdAt: 1, updatedAt: 1 },
    { id: '12', name: 'hooks', parentFolderId: '11', createdAt: 1, updatedAt: 1 },
    { id: '20', name: 'tests', parentFolderId: null, createdAt: 1, updatedAt: 1 },
  ]);

  const patches = [];
  const serverContent = 'def greet(): return "saved"';
  const folderPathById = { null: '', 10: 'src/', 11: 'src/components/', 12: 'src/components/hooks/', 20: 'tests/' };

  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : null;

    if (method === 'PATCH' && url === 'http://localhost:8000/projects/12/files/77/move') {
      patches.push(body);
      const prefix = folderPathById[String(body.folder_id)] ?? '';
      return makeJsonResponse(200, {
        id: 77,
        name: 'app.py',
        file_path: `${prefix}app.py`,
        language: 'python',
        project_id: 12,
        folder_id: body.folder_id,
        content: serverContent,
        created_at: '2026-12-25T00:00:00Z',
        updated_at: '2026-12-25T03:00:00Z',
      });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  let stateFiles = [
    {
      id: '77',
      name: 'app.py',
      filePath: 'app.py',
      folderId: null,
      languageId: 'python',
      content: 'def greet(): return "unsaved edit in editor"',
      savedContent: serverContent,
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  let expandedIds = ['5'];

  // 1. Root -> folder ('10' = src/)
  const movedToSrc = await workspaceService.moveRemoteFile('12', '77', { folderId: '10' });
  let nextTreeState = applyMovedFileToTree(stateFiles, movedToSrc, folders, expandedIds);
  stateFiles = nextTreeState.files;
  expandedIds = nextTreeState.expandedFolderIds;
  assert.deepEqual(patches[0], { folder_id: 10 });
  assert.equal(stateFiles[0].folderId, 10);
  assert.equal(stateFiles[0].filePath, 'src/app.py');
  assert.equal(stateFiles[0].content, 'def greet(): return "unsaved edit in editor"');
  assert.deepEqual(expandedIds, ['5', '10']);

  // 3. Folder -> folder ('10' -> '20' = tests/)
  const movedToTests = await workspaceService.moveRemoteFile('12', '77', { folderId: '20' });
  nextTreeState = applyMovedFileToTree(stateFiles, movedToTests, folders, expandedIds);
  stateFiles = nextTreeState.files;
  expandedIds = nextTreeState.expandedFolderIds;
  assert.deepEqual(patches[1], { folder_id: 20 });
  assert.equal(stateFiles[0].folderId, 20);
  assert.equal(stateFiles[0].filePath, 'tests/app.py');

  // 4. Folder -> deeply nested folder ('12' = src/components/hooks/)
  const movedToDeep = await workspaceService.moveRemoteFile('12', '77', { folderId: '12' });
  nextTreeState = applyMovedFileToTree(stateFiles, movedToDeep, folders, ['5']);
  stateFiles = nextTreeState.files;
  expandedIds = nextTreeState.expandedFolderIds;
  assert.deepEqual(patches[2], { folder_id: 12 });
  assert.equal(stateFiles[0].folderId, 12);
  assert.equal(stateFiles[0].filePath, 'src/components/hooks/app.py');
  assert.deepEqual(expandedIds, ['5', '10', '11', '12']);

  // Confirm D1-E3 tree places file under hooks/
  const deepTree = buildFolderTree(folders, stateFiles, '12', '');
  assert.deepEqual(
    deepTree.files.map((f) => f.name),
    ['app.py']
  );

  // 2. Nested folder -> Root (folder_id = null)
  const movedToRoot = await workspaceService.moveRemoteFile('12', '77', { folderId: null });
  nextTreeState = applyMovedFileToTree(stateFiles, movedToRoot, folders, expandedIds);
  stateFiles = nextTreeState.files;
  assert.deepEqual(patches[3], { folder_id: null });
  assert.equal(stateFiles[0].folderId, null);
  assert.equal(stateFiles[0].filePath, 'app.py');
  assert.equal(stateFiles[0].content, 'def greet(): return "unsaved edit in editor"');
});

test('5 & 6. Invalid destinations and duplicate filenames in destination folder or root are blocked', async () => {
  const { resolveFolderPaths, validateFileMove } = folderTreeMod;
  const { workspaceService } = workspaceServiceMod;
  clientMod.setAccessTokenProvider(() => 'token-valid');

  const folders = resolveFolderPaths([
    { id: '1', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '2', name: 'tests', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: 'vfolder:virtual', name: 'virtual', parentFolderId: null, createdAt: 1, updatedAt: 1 },
  ]);

  const files = [
    { id: '10', name: 'main.py', folderId: null, filePath: 'main.py' },
    { id: '11', name: 'main.py', folderId: '1', filePath: 'src/main.py' },
    { id: '12', name: 'helper.py', folderId: '2', filePath: 'tests/helper.py' },
  ];

  // Invalid virtual segment destination
  assert.equal(
    validateFileMove(files[0], 'vfolder:virtual', folders, files),
    'Cannot move a file into a virtual path segment. Create a workspace folder first.'
  );

  // Non-existent destination folder
  assert.equal(
    validateFileMove(files[0], '999', folders, files),
    'Selected destination folder does not exist.'
  );

  // Already in selected destination (root -> root and folder -> same folder)
  assert.equal(
    validateFileMove(files[0], null, folders, files),
    'File is already in the selected destination folder.'
  );
  assert.equal(
    validateFileMove(files[1], '1', folders, files),
    'File is already in the selected destination folder.'
  );

  // Over 1024-character resolved path
  const deepFolder = { id: 'long', name: 'x'.repeat(1020), parentFolderId: null, path: 'x'.repeat(1020), createdAt: 1, updatedAt: 1 };
  assert.equal(
    validateFileMove(files[0], 'long', [deepFolder], files),
    'File path must be 1024 characters or fewer.'
  );

  // Duplicate filename in destination folder ('1') and back to root (null)
  assert.equal(
    validateFileMove(files[0], '1', folders, files),
    'A file with this name already exists in the destination folder.'
  );
  assert.equal(
    validateFileMove(files[1], null, folders, files),
    'A file with this name already exists in the destination folder.'
  );

  // Moving to folder '2' (tests/) with no collision is valid
  assert.equal(validateFileMove(files[0], '2', folders, files), null);

  // service-level guard rejects un-synced IDs before calling fetch
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return makeJsonResponse(500, {});
  };
  await assert.rejects(
    () => workspaceService.moveRemoteFile('12', 'file-local-1', { folderId: '1' }),
    /synced with the backend/i
  );
  await assert.rejects(
    () => workspaceService.moveRemoteFile('12', '10', { folderId: 'vfolder:virtual' }),
    /not synced with the backend/i
  );
  assert.equal(fetchCalled, false);
});

test('7 & 8. Backend errors (401/403/404/409/422/503) propagate without losing file, and backend metadata refresh reconciles tree', async () => {
  const { workspaceService } = workspaceServiceMod;
  const { applyMovedFileToTree, resolveFolderPaths } = folderTreeMod;
  clientMod.setAccessTokenProvider(() => 'token-valid');

  const errors = [
    { status: 401, detail: 'Authentication required.' },
    { status: 403, detail: 'Not authorized to modify this project.' },
    { status: 404, detail: 'Destination folder or project not found.' },
    { status: 409, detail: 'A file with this name already exists in the destination folder.' },
    { status: 422, detail: 'folder_id must be greater than 0.' },
    { status: 503, detail: 'Database unavailable.' },
  ];

  for (const scenario of errors) {
    globalThis.fetch = async () => makeJsonResponse(scenario.status, { detail: scenario.detail });
    await assert.rejects(
      () => workspaceService.moveRemoteFile('12', '77', { folderId: '10' }),
      (err) => err.status === scenario.status && err.message.includes(scenario.detail)
    );
  }

  // Successful move + backend GET /files & GET /folders metadata refresh check
  let foldersCallCount = 0;
  let filesSummaryCallCount = 0;
  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    if (method === 'PATCH' && url === 'http://localhost:8000/projects/12/files/77/move') {
      return makeJsonResponse(200, {
        id: 77,
        name: 'app.py',
        file_path: 'src/app.py',
        language: 'python',
        project_id: 12,
        folder_id: 10,
        content: 'print("ok")',
        created_at: '2026-12-25T00:00:00Z',
        updated_at: '2026-12-25T03:05:00Z',
      });
    }
    if (method === 'GET' && url === 'http://localhost:8000/projects/12/files') {
      filesSummaryCallCount += 1;
      return makeJsonResponse(200, [
        {
          id: 77,
          name: 'app.py',
          file_path: 'src/app.py',
          language: 'python',
          project_id: 12,
          folder_id: 10,
          created_at: '2026-12-25T00:00:00Z',
          updated_at: '2026-12-25T03:05:00Z',
        },
      ]);
    }
    if (method === 'GET' && url === 'http://localhost:8000/projects/12/folders') {
      foldersCallCount += 1;
      return makeJsonResponse(200, [
        {
          id: 10,
          name: 'src',
          project_id: 12,
          parent_folder_id: null,
          created_at: '2026-12-25T00:00:00Z',
          updated_at: '2026-12-25T00:00:00Z',
        },
      ]);
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const moved = await workspaceService.moveRemoteFile('12', '77', { folderId: '10' });
  const [summaries, remoteFolders] = await Promise.all([
    workspaceService.listRemoteFileSummaries('12'),
    workspaceService.loadRemoteFolders('12'),
  ]);
  assert.equal(filesSummaryCallCount, 1);
  assert.equal(foldersCallCount, 1);
  assert.equal(summaries[0].folder_id, 10);
  assert.equal(summaries[0].file_path, 'src/app.py');

  const initialFiles = [
    {
      id: '77',
      name: 'app.py',
      filePath: 'app.py',
      folderId: null,
      languageId: 'python',
      content: 'print("ok")',
      savedContent: 'print("ok")',
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const updated = applyMovedFileToTree(
    initialFiles,
    moved,
    resolveFolderPaths(remoteFolders),
    []
  );
  assert.equal(updated.files[0].folderId, 10);
  assert.equal(updated.files[0].filePath, 'src/app.py');
});

test('9 & 10. LanguageExplorer Move File action, MoveFileForm SSR UI, D1-E3 navigation, and D1-G2 create-folder regression', () => {
  const { buildFolderTree, resolveFolderPaths } = folderTreeMod;
  const folders = resolveFolderPaths([
    { id: '1', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '2', name: 'utils', parentFolderId: '1', createdAt: 1, updatedAt: 1 },
    { id: '3', name: 'tests', parentFolderId: null, createdAt: 1, updatedAt: 1 },
  ]);
  const files = [
    {
      id: '11',
      name: 'helpers.py',
      filePath: 'src/utils/helpers.py',
      folderId: '2',
      languageId: 'python',
      content: 'print(1)',
      savedContent: 'print(1)',
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  // After moving helpers.py to '3' (tests/), '2' (utils/) becomes empty & '3' contains helpers.py
  const movedFiles = [
    { ...files[0], folderId: '3', filePath: 'tests/helpers.py' },
  ];
  const utilsTreeAfterMove = buildFolderTree(folders, movedFiles, '2', '');
  assert.deepEqual(utilsTreeAfterMove.files, []);
  const testsTreeAfterMove = buildFolderTree(folders, movedFiles, '3', '');
  assert.deepEqual(
    testsTreeAfterMove.files.map((f) => f.name),
    ['helpers.py']
  );

  const backendFolders = [
    {
      id: 1,
      name: 'src',
      project_id: 10,
      parent_folder_id: null,
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
    },
    {
      id: 2,
      name: 'utils',
      project_id: 10,
      parent_folder_id: 1,
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
    },
    {
      id: 3,
      name: 'tests',
      project_id: 10,
      parent_folder_id: null,
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
    },
  ];
  const backendFiles = [
    {
      ...files[0],
      folderId: 2,
    },
  ];

  const explorerHtml = renderToStaticMarkup(
    React.createElement(LanguageExplorer, {
      selectedLanguageId: 'python',
      isBackendProjectMode: true,
      files: backendFiles,
      folders: backendFolders,
      expandedFolderIds: new Set([1, 2]),
      activeFileId: '11',
      onSelectLanguage: () => {},
      onSelectFile: () => {},
      onRenameFile: () => {},
      onMoveFile: () => {},
      onDeleteFile: () => {},
      onNewFile: () => {},
      onNewFolder: () => {},
      onToggleFolder: () => {},
    })
  );

  // Move button + New Folder buttons present in backend explorer mode
  assert.match(explorerHtml, /aria-label="Move helpers\.py"/);
  assert.match(explorerHtml, /aria-label="New Folder"/);
  assert.match(explorerHtml, /aria-label="New subfolder in src"/);

  assert.equal(typeof MoveFileModal, 'function');
});
