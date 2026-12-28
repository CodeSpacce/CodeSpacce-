import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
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

function makeJsonResponse(status, body, extraHeaders = {}) {
  const text = body === null ? '' : JSON.stringify(body);
  const headers = new Headers(
    body === null ? extraHeaders : { 'content-type': 'application/json', ...extraHeaders }
  );
  return new Response(text, { status, headers });
}

let viteServer;
let clientMod;
let cloudSyncMod;
let workspaceServiceMod;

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
    appType: 'custom',
  });

  clientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  cloudSyncMod = await viteServer.ssrLoadModule('/src/utils/cloudSync.ts');
  workspaceServiceMod = await viteServer.ssrLoadModule('/src/services/workspaceService.ts');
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

test('deriveCloudSyncInfo distinguishes localStorage saves honestly across unconfigured, guest, demo, and scratchpad modes', () => {
  const { deriveCloudSyncInfo } = cloudSyncMod;
  const cleanFile = { id: 'file-cpp-main', name: 'main.cpp', content: 'int main(){}', savedContent: 'int main(){}' };
  const dirtyFile = { id: 'file-cpp-main', name: 'main.cpp', content: 'int main(){return 0;}', savedContent: 'int main(){}' };

  const unconfigured = deriveCloudSyncInfo({
    projectId: '12',
    isRemoteProject: false,
    isApiConfigured: false,
    isAuthenticated: true,
    isOnline: true,
    files: [cleanFile],
    activeFile: cleanFile,
    saveStatus: 'saved',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: null,
    lastCloudSyncedAt: null,
    lastLocalSavedAt: Date.UTC(2026, 11, 25, 8, 30),
  });
  assert.equal(unconfigured.mode, 'local');
  assert.equal(unconfigured.state, 'local-only');
  assert.equal(unconfigured.headerLabel, 'Saved locally');
  assert.equal(unconfigured.statusBarLabel, 'Local Only');
  assert.equal(unconfigured.storageLabel, 'Local Storage');
  assert.equal(unconfigured.canRetry, false);
  assert.match(unconfigured.tooltip, /VITE_API_BASE_URL.*unset/i);

  const demoProject = deriveCloudSyncInfo({
    projectId: 'proj-cpp-algorithms',
    isRemoteProject: false,
    isApiConfigured: true,
    isAuthenticated: true,
    isOnline: true,
    files: [cleanFile],
    activeFile: cleanFile,
    saveStatus: 'saved',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: null,
    lastCloudSyncedAt: null,
    lastLocalSavedAt: null,
  });
  assert.equal(demoProject.state, 'local-only');
  assert.equal(demoProject.statusBarLabel, 'Local Only');
  assert.match(demoProject.tooltip, /Local preview project/i);

  const localUnsaved = deriveCloudSyncInfo({
    projectId: undefined,
    isRemoteProject: false,
    isApiConfigured: true,
    isAuthenticated: false,
    isOnline: true,
    files: [dirtyFile],
    activeFile: dirtyFile,
    saveStatus: 'unsaved',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: null,
    lastCloudSyncedAt: null,
    lastLocalSavedAt: null,
  });
  assert.equal(localUnsaved.state, 'local-unsaved');
  assert.equal(localUnsaved.headerLabel, 'Unsaved (local only)');
  assert.equal(localUnsaved.statusBarLabel, 'Local Modified');

  const localError = deriveCloudSyncInfo({
    projectId: undefined,
    isRemoteProject: false,
    isApiConfigured: false,
    isAuthenticated: false,
    isOnline: true,
    files: [dirtyFile],
    activeFile: dirtyFile,
    saveStatus: 'error',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: 'QuotaExceededError',
    lastCloudSyncedAt: null,
    lastLocalSavedAt: null,
  });
  assert.equal(localError.state, 'local-error');
  assert.equal(localError.headerLabel, 'Local save failed');
  assert.equal(localError.statusBarLabel, 'Local Error');
});

test('deriveCloudSyncInfo surfaces cloud syncing, synced, unsynced, local buffer, offline, and load/save failure states accurately', () => {
  const { deriveCloudSyncInfo } = cloudSyncMod;
  const remoteClean = { id: '30', name: 'Main.java', content: 'class Main {}', savedContent: 'class Main {}' };
  const remoteDirty = { id: '30', name: 'Main.java', content: 'class Main { int x = 1; }', savedContent: 'class Main {}' };
  const localBuffer = { id: 'file-python-1700', name: 'scratch.py', content: 'print(1)', savedContent: 'print(1)' };

  const loading = deriveCloudSyncInfo({
    projectId: '12',
    isRemoteProject: true,
    isApiConfigured: true,
    isAuthenticated: true,
    isOnline: true,
    files: [],
    activeFile: null,
    saveStatus: 'saved',
    isRemoteLoading: true,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: null,
    lastCloudSyncedAt: null,
    lastLocalSavedAt: null,
  });
  assert.equal(loading.state, 'cloud-syncing');
  assert.equal(loading.headerLabel, 'Loading cloud files...');
  assert.equal(loading.statusBarLabel, 'Syncing...');

  const loadFailed = deriveCloudSyncInfo({
    projectId: '12',
    isRemoteProject: true,
    isApiConfigured: true,
    isAuthenticated: true,
    isOnline: true,
    files: [],
    activeFile: null,
    saveStatus: 'error',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: 'Database connection unavailable.',
    syncError: 'Database connection unavailable.',
    lastCloudSyncedAt: null,
    lastLocalSavedAt: null,
  });
  assert.equal(loadFailed.state, 'cloud-error');
  assert.equal(loadFailed.headerLabel, 'Cloud sync failed');
  assert.equal(loadFailed.statusBarLabel, 'Sync Error');
  assert.equal(loadFailed.storageLabel, 'Cloud Unsynced');
  assert.equal(loadFailed.canRetry, true);

  const offline = deriveCloudSyncInfo({
    projectId: '12',
    isRemoteProject: true,
    isApiConfigured: true,
    isAuthenticated: true,
    isOnline: false,
    files: [remoteDirty],
    activeFile: remoteDirty,
    saveStatus: 'unsaved',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: null,
    lastCloudSyncedAt: null,
    lastLocalSavedAt: null,
  });
  assert.equal(offline.state, 'cloud-offline');
  assert.equal(offline.headerLabel, 'Offline • Unsynced');
  assert.equal(offline.statusBarLabel, 'Offline');
  assert.equal(offline.canRetry, true);

  const localBufState = deriveCloudSyncInfo({
    projectId: '12',
    isRemoteProject: true,
    isApiConfigured: true,
    isAuthenticated: true,
    isOnline: true,
    files: [remoteClean, localBuffer],
    activeFile: localBuffer,
    saveStatus: 'saved',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: null,
    lastCloudSyncedAt: null,
    lastLocalSavedAt: null,
  });
  assert.equal(localBufState.state, 'cloud-local-buffer');
  assert.equal(localBufState.headerLabel, 'Local buffer (not in cloud)');
  assert.equal(localBufState.storageLabel, 'Not in Cloud');
  assert.equal(localBufState.canRetry, true);

  const unsynced = deriveCloudSyncInfo({
    projectId: '12',
    isRemoteProject: true,
    isApiConfigured: true,
    isAuthenticated: true,
    isOnline: true,
    files: [remoteDirty],
    activeFile: remoteDirty,
    saveStatus: 'unsaved',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: null,
    lastCloudSyncedAt: Date.UTC(2026, 11, 25, 8, 30),
    lastLocalSavedAt: null,
  });
  assert.equal(unsynced.state, 'cloud-unsaved');
  assert.equal(unsynced.headerLabel, 'Unsynced changes');
  assert.equal(unsynced.statusBarLabel, 'Unsynced');
  assert.equal(unsynced.pendingFileCount, 1);
  assert.equal(unsynced.canRetry, true);

  const synced = deriveCloudSyncInfo({
    projectId: '12',
    isRemoteProject: true,
    isApiConfigured: true,
    isAuthenticated: true,
    isOnline: true,
    files: [remoteClean],
    activeFile: remoteClean,
    saveStatus: 'saved',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: null,
    lastCloudSyncedAt: Date.UTC(2026, 11, 25, 8, 35),
    lastLocalSavedAt: null,
  });
  assert.equal(synced.mode, 'cloud');
  assert.equal(synced.state, 'cloud-synced');
  assert.equal(synced.headerLabel, 'Cloud synced');
  assert.equal(synced.statusBarLabel, 'Cloud Synced');
  assert.equal(synced.storageLabel, 'PostgreSQL Cloud');
  assert.equal(synced.canRetry, false);
});

test('workspaceService.saveRemoteFile persists edits cleanly and propagates server errors without faking sync', async () => {
  const { workspaceService } = workspaceServiceMod;
  clientMod.setAccessTokenProvider(() => 'cloud-jwt-token');

  let failNextPatch = false;
  globalThis.fetch = async (url, init = {}) => {
    if (init.method === 'PATCH' && url === 'http://localhost:8000/projects/12/files/30') {
      assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer cloud-jwt-token');
      const body = JSON.parse(String(init.body));
      if (failNextPatch) {
        return makeJsonResponse(503, { detail: 'PostgreSQL temporarily unreachable' });
      }
      return makeJsonResponse(200, {
        id: 30,
        name: body.name,
        file_path: body.name,
        language: body.language,
        project_id: 12,
        folder_id: null,
        content: body.content,
        created_at: '2026-12-25T00:00:00Z',
        updated_at: '2026-12-25T03:00:00Z',
      });
    }
    throw new Error(`Unexpected request: ${init.method} ${url}`);
  };

  const saved = await workspaceService.saveRemoteFile('12', {
    id: '30',
    name: 'Main.java',
    languageId: 'java',
    content: 'class Main { public static void main(String[] a){} }',
    savedContent: 'class Main {}',
    compilerVersion: 'OpenJDK 21.0.13.1 LTS',
    createdAt: 1,
    updatedAt: 1,
  });
  assert.equal(saved.id, '30');
  assert.equal(saved.savedContent, 'class Main { public static void main(String[] a){} }');
  assert.equal(saved.updatedAt, Date.parse('2026-12-25T03:00:00Z'));

  failNextPatch = true;
  await assert.rejects(
    () =>
      workspaceService.saveRemoteFile('12', {
        id: '30',
        name: 'Main.java',
        languageId: 'java',
        content: 'class Main { int broken = 1; }',
        savedContent: saved.savedContent,
        compilerVersion: 'OpenJDK 21.0.13.1 LTS',
        createdAt: 1,
        updatedAt: saved.updatedAt,
      }),
    (err) => {
      assert.equal(err.status, 503);
      assert.match(err.message, /PostgreSQL temporarily unreachable/);
      return true;
    }
  );
});
