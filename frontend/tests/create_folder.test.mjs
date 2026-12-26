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
let NewFolderForm;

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
  NewFolderForm = (
    await viteServer.ssrLoadModule('/src/components/workspace/WorkspaceModals.tsx')
  ).NewFolderForm;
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

test('1 & 2. Root-level and nested folder creation call POST /projects/{id}/folders and preserve tree expansion', async () => {
  const { workspaceService } = workspaceServiceMod;
  const { applyCreatedFolderToTree, buildFolderTree, resolveFolderPaths } = folderTreeMod;

  clientMod.setAccessTokenProvider(() => 'token-valid');
  const recordedRequests = [];

  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : null;
    recordedRequests.push({ method, url: String(url), body });

    if (method === 'POST' && url === 'http://localhost:8000/projects/12/folders') {
      const nextId = body.parent_folder_id === null ? 10 : 11;
      return makeJsonResponse(201, {
        id: nextId,
        name: body.name,
        project_id: 12,
        parent_folder_id: body.parent_folder_id,
        created_at: '2026-12-25T02:00:00Z',
        updated_at: '2026-12-25T02:00:00Z',
      });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  // Root-level folder creation
  const rootCreated = await workspaceService.createRemoteFolder('12', {
    name: '  src  ',
    parentFolderId: null,
  });
  assert.deepEqual(recordedRequests[0], {
    method: 'POST',
    url: 'http://localhost:8000/projects/12/folders',
    body: { name: 'src', parent_folder_id: null },
  });
  assert.equal(rootCreated.id, '10');
  assert.equal(rootCreated.name, 'src');
  assert.equal(rootCreated.parentFolderId, null);

  const initialExisting = resolveFolderPaths([
    { id: '5', name: 'docs', parentFolderId: null, createdAt: 1, updatedAt: 1 },
  ]);
  const afterRoot = applyCreatedFolderToTree(initialExisting, rootCreated, ['5'], null);
  assert.deepEqual(afterRoot.expandedFolderIds, ['5']);
  assert.deepEqual(
    afterRoot.folders.map((f) => f.path),
    ['docs', 'src']
  );

  // Nested folder creation inside folder '10' ('src')
  const nestedCreated = await workspaceService.createRemoteFolder('12', {
    name: 'utils',
    parentFolderId: '10',
  });
  assert.deepEqual(recordedRequests[1], {
    method: 'POST',
    url: 'http://localhost:8000/projects/12/folders',
    body: { name: 'utils', parent_folder_id: 10 },
  });
  assert.equal(nestedCreated.id, '11');
  assert.equal(nestedCreated.parentFolderId, '10');

  const afterNested = applyCreatedFolderToTree(afterRoot.folders, nestedCreated, ['5'], '10');
  assert.equal(afterNested.createdFolder.path, 'src/utils');
  assert.deepEqual(afterNested.expandedFolderIds, ['5', '10']);

  // Newly created nested folder is navigable via D1-E3 buildFolderTree
  const scopedTree = buildFolderTree(afterNested.folders, [], '11', '');
  assert.deepEqual(
    scopedTree.breadcrumbs.map((b) => b.name),
    ['Root', 'src', 'utils']
  );
  assert.equal(scopedTree.parentFolderId, '10');
});

test('3. Folder name validation rejects blank, dot traversal, separators, null bytes, and >255 chars', () => {
  const { validateFolderName } = folderTreeMod;
  const folders = [];

  assert.equal(validateFolderName('', folders, null), 'Folder name cannot be blank.');
  assert.equal(validateFolderName('   \t ', folders, null), 'Folder name cannot be blank.');
  assert.equal(validateFolderName('.', folders, null), "Folder name cannot be '.' or '..'.");
  assert.equal(validateFolderName('..', folders, null), "Folder name cannot be '.' or '..'.");
  assert.equal(
    validateFolderName('src/utils', folders, null),
    'Folder name cannot contain path separators or null bytes.'
  );
  assert.equal(
    validateFolderName('src\\utils', folders, null),
    'Folder name cannot contain path separators or null bytes.'
  );
  assert.equal(
    validateFolderName('bad\0name', folders, null),
    'Folder name cannot contain path separators or null bytes.'
  );
  assert.equal(
    validateFolderName('a'.repeat(256), folders, null),
    'Folder name must be 255 characters or fewer.'
  );
  assert.equal(validateFolderName('a'.repeat(255), folders, null), null);
  assert.equal(validateFolderName('  valid_dir-1  ', folders, null), null);
});

test('4. Duplicate sibling folder names are rejected only within the same parent folder', () => {
  const { resolveFolderPaths, validateFolderName } = folderTreeMod;
  const folders = resolveFolderPaths([
    { id: '1', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '2', name: 'tests', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '3', name: 'utils', parentFolderId: '1', createdAt: 1, updatedAt: 1 },
    { id: 'vfolder:virtual_only', name: 'virtual_only', parentFolderId: null, createdAt: 1, updatedAt: 1 },
  ]);

  // Duplicate in root
  assert.equal(
    validateFolderName('  src ', folders, null),
    'A folder with this name already exists in this location.'
  );
  // Duplicate in same nested parent
  assert.equal(
    validateFolderName('utils', folders, '1'),
    'A folder with this name already exists in this location.'
  );
  // Same name in a DIFFERENT parent folder is valid
  assert.equal(validateFolderName('utils', folders, '2'), null);
  // Creating a real folder matching a virtual folder segment promotes it cleanly
  assert.equal(validateFolderName('virtual_only', folders, null), null);
});

test('5. Backend API errors (409, 403, 404, 503) propagate honestly without mock fallback', async () => {
  const { workspaceService } = workspaceServiceMod;
  clientMod.setAccessTokenProvider(() => 'token-valid');

  const scenarios = [
    { status: 409, detail: 'A folder with this name already exists in this location.' },
    { status: 403, detail: 'Not authorized to create folders in this project.' },
    { status: 404, detail: 'Parent folder not found in this project.' },
    { status: 503, detail: 'Database temporarily unavailable.' },
  ];

  for (const scenario of scenarios) {
    globalThis.fetch = async () => makeJsonResponse(scenario.status, { detail: scenario.detail });
    await assert.rejects(
      () =>
        workspaceService.createRemoteFolder('12', {
          name: 'components',
          parentFolderId: '1',
        }),
      (err) => err.status === scenario.status && err.message.includes(scenario.detail)
    );
  }

  // Non-synced / virtual parent ID rejects without making a malformed API request
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return makeJsonResponse(500, {});
  };
  await assert.rejects(
    () =>
      workspaceService.createRemoteFolder('12', {
        name: 'sub',
        parentFolderId: 'vfolder:src',
      }),
    /not synced with the backend/i
  );
  assert.equal(fetchCalled, false);
  assert.deepEqual(workspaceService.loadLocalFolders('12'), []);
});

test('6. Folder tree refresh via loadRemoteFolders, local storage persistence, and creating files inside new folders', async () => {
  const { workspaceService } = workspaceServiceMod;
  const { buildFolderTree } = folderTreeMod;

  clientMod.setAccessTokenProvider(() => 'token-valid');
  const serverFolders = [
    {
      id: 1,
      name: 'src',
      project_id: 12,
      parent_folder_id: null,
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
    },
  ];

  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : null;

    if (method === 'POST' && url === 'http://localhost:8000/projects/12/folders') {
      const record = {
        id: 25,
        name: body.name,
        project_id: 12,
        parent_folder_id: body.parent_folder_id,
        created_at: '2026-12-25T02:10:00Z',
        updated_at: '2026-12-25T02:10:00Z',
      };
      serverFolders.push(record);
      return makeJsonResponse(201, record);
    }
    if (method === 'GET' && url === 'http://localhost:8000/projects/12/folders') {
      return makeJsonResponse(200, serverFolders);
    }
    if (method === 'POST' && url === 'http://localhost:8000/projects/12/files') {
      return makeJsonResponse(201, {
        id: 88,
        name: body.name,
        file_path: `src/services/${body.name}`,
        folder_id: body.folder_id,
        language: body.language,
        content: body.content,
        created_at: '2026-12-25T02:11:00Z',
        updated_at: '2026-12-25T02:11:00Z',
      });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  await workspaceService.createRemoteFolder('12', {
    name: 'services',
    parentFolderId: '1',
  });

  const refreshedFolders = await workspaceService.loadRemoteFolders('12');
  assert.deepEqual(
    refreshedFolders.map((f) => [f.id, f.path]),
    [
      ['1', 'src'],
      ['25', 'src/services'],
    ]
  );

  const createdFile = await workspaceService.createRemoteFile('12', {
    name: 'runner.py',
    folderId: '25',
    languageId: 'python',
    content: 'print("ok")',
  });
  const scopedTree = buildFolderTree(refreshedFolders, [createdFile], '25', '');
  assert.deepEqual(
    scopedTree.breadcrumbs.map((b) => b.name),
    ['Root', 'src', 'services']
  );
  assert.deepEqual(
    scopedTree.files.map((f) => f.name),
    ['runner.py']
  );

  // Offline/local folder persistence round-trip
  const localSave = workspaceService.saveLocalFolders(refreshedFolders, 'proj-local-1');
  assert.equal(localSave.error, undefined);
  const loadedLocal = workspaceService.loadLocalFolders('proj-local-1');
  assert.deepEqual(
    loadedLocal.map((f) => f.path),
    ['src', 'src/services']
  );
});

test('7. LanguageExplorer folder creation controls, NewFolderModal UI, and D1-E3 regression', () => {
  const { resolveFolderPaths } = folderTreeMod;
  const folders = resolveFolderPaths([
    { id: '1', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '2', name: 'utils', parentFolderId: '1', createdAt: 1, updatedAt: 1 },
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

  const explorerHtml = renderToStaticMarkup(
    React.createElement(LanguageExplorer, {
      selectedLanguageId: 'python',
      files,
      folders,
      currentFolderId: null,
      expandedFolderIds: ['1', '2'],
      activeFileId: '11',
      onSelectLanguage: () => {},
      onSelectFile: () => {},
      onRenameFile: () => {},
      onDeleteFile: () => {},
      onNewFile: () => {},
      onNewFolder: () => {},
      onNavigateFolder: () => {},
      onToggleFolderExpanded: () => {},
    })
  );

  assert.match(explorerHtml, /aria-label="New Folder"/);
  assert.match(explorerHtml, /aria-label="Create folder"/);
  assert.match(explorerHtml, /aria-label="New subfolder in src"/);
  assert.match(explorerHtml, /aria-label="Folder breadcrumbs"/);
  assert.match(explorerHtml, /helpers\.py/);

  const formHtml = renderToStaticMarkup(
    React.createElement(NewFolderForm, {
      folders,
      defaultParentFolderId: '1',
      onClose: () => {},
      onCreate: async () => ({ ok: true }),
    })
  );

  assert.match(formHtml, /Parent Location/);
  assert.match(formHtml, /src\//);
  assert.match(formHtml, /Folder Name/);
  assert.match(formHtml, /Create Folder/);
  assert.match(formHtml, /Cancel/);
});
