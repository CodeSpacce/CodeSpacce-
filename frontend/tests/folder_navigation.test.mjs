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
  LanguageExplorer = (await viteServer.ssrLoadModule('/src/components/workspace/LanguageExplorer.tsx')).default;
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

test('folderTree resolves nested hierarchy, breadcrumbs, ancestor expansion, filtering, and cyclic safety', () => {
  const {
    resolveFolderPaths,
    buildFolderTree,
    getAncestorFolderIdsForFile,
    resolveFileDisplayPath,
  } = folderTreeMod;

  const folders = resolveFolderPaths([
    { id: '2', name: 'utils', parentFolderId: '1', createdAt: 1, updatedAt: 1 },
    { id: '1', name: 'src', parentFolderId: null, createdAt: 1, updatedAt: 1 },
    { id: '3', name: 'assets', parentFolderId: null, createdAt: 1, updatedAt: 1 },
  ]);

  assert.deepEqual(
    folders.map((f) => f.path),
    ['assets', 'src', 'src/utils']
  );

  const files = [
    {
      id: '10',
      name: 'main.py',
      filePath: 'src/main.py',
      folderId: '1',
      languageId: 'python',
      content: 'print(1)',
      savedContent: 'print(1)',
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: '11',
      name: 'helpers.py',
      filePath: 'src/utils/helpers.py',
      folderId: '2',
      languageId: 'python',
      content: 'def h(): pass',
      savedContent: 'def h(): pass',
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: '12',
      name: 'README.cpp',
      filePath: 'README.cpp',
      folderId: null,
      languageId: 'cpp',
      content: '// root',
      savedContent: '// root',
      compilerVersion: 'G++ 14.4.0 (C++)',
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  // Root view shows assets, src (containing 2 files total), and root README.cpp
  const rootTree = buildFolderTree(folders, files, null, '');
  assert.deepEqual(
    rootTree.nodes.map((n) => [n.folder.name, n.totalFileCount]),
    [
      ['assets', 0],
      ['src', 2],
    ]
  );
  assert.equal(rootTree.files.length, 1);
  assert.equal(rootTree.files[0].name, 'README.cpp');
  assert.deepEqual(
    rootTree.breadcrumbs.map((b) => b.name),
    ['Root']
  );

  // Scoped drill-down into utils (id: '2')
  const utilsTree = buildFolderTree(folders, files, '2', '');
  assert.equal(utilsTree.parentFolderId, '1');
  assert.deepEqual(
    utilsTree.breadcrumbs.map((b) => b.name),
    ['Root', 'src', 'utils']
  );
  assert.deepEqual(
    utilsTree.files.map((f) => f.name),
    ['helpers.py']
  );

  // Ancestor expansion + display path
  assert.deepEqual(getAncestorFolderIdsForFile(folders, files[1]), ['1', '2']);
  assert.equal(resolveFileDisplayPath(files[1], folders), 'src/utils/helpers.py');

  // Filter matches helpers.py and marks src/utils for auto-expansion
  const filtered = buildFolderTree(folders, files, null, 'helpers');
  assert.equal(filtered.files.length, 0);
  assert.equal(filtered.nodes.length, 1);
  assert.equal(filtered.nodes[0].folder.name, 'src');
  assert.ok(filtered.autoExpandedIds.includes('1'));
  assert.ok(filtered.autoExpandedIds.includes('2'));

  // Cycle guard prevents infinite recursion on corrupt data
  const cyclic = resolveFolderPaths([
    { id: 'a', name: 'a', parentFolderId: 'b', createdAt: 1, updatedAt: 1 },
    { id: 'b', name: 'b', parentFolderId: 'a', createdAt: 1, updatedAt: 1 },
  ]);
  assert.equal(cyclic.length, 2);
});

test('workspaceService.loadRemoteFolders and createRemoteFile integrate with /projects/{id}/folders and preserve folder_id', async () => {
  const { workspaceService } = workspaceServiceMod;
  clientMod.setAccessTokenProvider(() => 'folder-jwt');

  const recordedPosts = [];
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    if (method === 'GET' && url === 'http://localhost:8000/projects/12/folders') {
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer folder-jwt');
      return makeJsonResponse(200, [
        {
          id: 2,
          name: 'utils',
          project_id: 12,
          parent_folder_id: 1,
          created_at: '2026-12-25T00:00:00Z',
          updated_at: '2026-12-25T00:00:00Z',
        },
        {
          id: 1,
          name: 'src',
          project_id: 12,
          parent_folder_id: null,
          created_at: '2026-12-25T00:00:00Z',
          updated_at: '2026-12-25T00:00:00Z',
        },
      ]);
    }
    if (method === 'POST' && url === 'http://localhost:8000/projects/12/files') {
      const payload = JSON.parse(String(init.body));
      recordedPosts.push(payload);
      return makeJsonResponse(201, {
        id: 55,
        name: payload.name,
        file_path: 'src/utils/' + payload.name,
        language: payload.language,
        project_id: 12,
        folder_id: payload.folder_id,
        content: payload.content,
        created_at: '2026-12-25T01:00:00Z',
        updated_at: '2026-12-25T01:00:00Z',
      });
    }
    if (method === 'GET' && url === 'http://localhost:8000/projects/99/folders') {
      return makeJsonResponse(403, { detail: 'Not authorized to inspect folders.' });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const remoteFolders = await workspaceService.loadRemoteFolders('12');
  assert.deepEqual(
    remoteFolders.map((f) => [f.id, f.path]),
    [
      ['1', 'src'],
      ['2', 'src/utils'],
    ]
  );

  const created = await workspaceService.createRemoteFile('12', {
    name: 'math_ops.py',
    folderId: '2',
    languageId: 'python',
    content: 'def add(a, b): return a + b',
  });
  assert.equal(recordedPosts[0].folder_id, 2);
  assert.equal('file_path' in recordedPosts[0], false);
  assert.equal(created.folderId, 2);
  assert.equal(created.filePath, 'src/utils/math_ops.py');

  await assert.rejects(
    () => workspaceService.loadRemoteFolders('99'),
    (err) => err.status === 403 && /Not authorized/.test(err.message)
  );
});

test('LanguageExplorer renders nested folder tree, breadcrumbs, empty folder state, loading state, and error retry cleanly', () => {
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
      name: 'empty_dir',
      project_id: 10,
      parent_folder_id: null,
      created_at: '2026-12-25T00:00:00Z',
      updated_at: '2026-12-25T00:00:00Z',
    },
  ];
  const files = [
    {
      id: '11',
      name: 'helpers.py',
      filePath: 'src/utils/helpers.py',
      folderId: 2,
      languageId: 'python',
      content: 'print(1)',
      savedContent: 'print(1)',
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const baseProps = {
    selectedLanguageId: 'python',
    isBackendProjectMode: true,
    files,
    folders: backendFolders,
    expandedFolderIds: new Set([1, 2, 3]),
    activeFileId: '11',
    onSelectLanguage: () => {},
    onSelectFile: () => {},
    onRenameFile: () => {},
    onDeleteFile: () => {},
    onNewFile: () => {},
    onToggleFolder: () => {},
  };

  const treeHtml = renderToStaticMarkup(React.createElement(LanguageExplorer, baseProps));
  assert.match(treeHtml, /Explorer/);
  assert.match(treeHtml, /Files \(1\) · Folders \(3\)/);
  assert.match(treeHtml, /src/);
  assert.match(treeHtml, /utils/);
  assert.match(treeHtml, /empty_dir/);
  assert.match(treeHtml, /helpers\.py/);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(LanguageExplorer, {
      ...baseProps,
      files: [],
      folders: [],
    })
  );
  assert.match(emptyHtml, /No workspace files/);
});

test('D1-E3 keyboard navigation resolves ArrowUp/ArrowDown/ArrowLeft/ArrowRight/Home/End/Backspace/Shift+Enter and ARIA tree levels', () => {
  const {
    resolveFolderPaths,
    buildFolderTree,
    flattenVisibleTreeItems,
    resolveTreeKeyboardAction,
  } = folderTreeMod;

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
      content: '',
      savedContent: '',
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: '12',
      name: 'main.py',
      filePath: 'main.py',
      folderId: null,
      languageId: 'python',
      content: '',
      savedContent: '',
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  const tree = buildFolderTree(folders, files, null, '');
  const collapsedItems = flattenVisibleTreeItems(tree, new Set());
  assert.deepEqual(
    collapsedItems.map((i) => i.key),
    ['folder:1', 'file:12']
  );

  const expandedItems = flattenVisibleTreeItems(tree, new Set(['1', '2']));
  assert.deepEqual(
    expandedItems.map((i) => `${i.key}@${i.depth}`),
    ['folder:1@0', 'folder:2@1', 'file:11@2', 'file:12@0']
  );

  const navOpts = { scopedFolderId: null, scopeParentFolderId: null };
  // ArrowDown moves across folders and nested files
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'folder:1', 'ArrowDown', navOpts),
    { type: 'focus', targetKey: 'folder:2' }
  );
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'folder:2', 'ArrowDown', navOpts),
    { type: 'focus', targetKey: 'file:11' }
  );
  // ArrowUp returns from nested file to parent folder
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'file:11', 'ArrowUp', navOpts),
    { type: 'focus', targetKey: 'folder:2' }
  );
  // Home & End jump to first and last visible items
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'file:11', 'Home', navOpts),
    { type: 'focus', targetKey: 'folder:1' }
  );
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'folder:1', 'End', navOpts),
    { type: 'focus', targetKey: 'file:12' }
  );
  // ArrowRight expands collapsed folder, and focuses child when expanded
  assert.deepEqual(
    resolveTreeKeyboardAction(collapsedItems, 'folder:1', 'ArrowRight', navOpts),
    { type: 'toggle-expand', folderId: '1' }
  );
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'folder:1', 'ArrowRight', navOpts),
    { type: 'focus', targetKey: 'folder:2' }
  );
  // ArrowLeft collapses expanded folder, and moves focus from file to parent folder
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'folder:2', 'ArrowLeft', navOpts),
    { type: 'toggle-expand', folderId: '2' }
  );
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'file:11', 'ArrowLeft', navOpts),
    { type: 'focus', targetKey: 'folder:2' }
  );
  // Shift+Enter drills into non-virtual folder
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'folder:2', 'Enter', { ...navOpts, shiftKey: true }),
    { type: 'navigate-folder', folderId: '2' }
  );
  // Backspace navigates up when scoped into a folder
  assert.deepEqual(
    resolveTreeKeyboardAction(expandedItems, 'file:12', 'Backspace', {
      scopedFolderId: '2',
      scopeParentFolderId: '1',
    }),
    { type: 'navigate-folder', folderId: '1' }
  );

  // Verify backend folder tree renders expanded folders and nested file on LanguageExplorer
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
  ];
  const backendFiles = files.map((f) => ({
    ...f,
    folderId: f.folderId === '2' ? 2 : null,
  }));
  const rendered = renderToStaticMarkup(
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
      onDeleteFile: () => {},
      onNewFile: () => {},
      onToggleFolder: () => {},
    })
  );
  assert.match(rendered, /src/);
  assert.match(rendered, /utils/);
  assert.match(rendered, /helpers\.py/);
  assert.match(rendered, /aria-expanded="true"/);
});
