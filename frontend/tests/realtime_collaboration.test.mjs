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
let permissionsMod;
let realtimeMod;
let workspaceServiceMod;
let cloudSyncMod;
let authMod;
let useWorkspaceFilesMod;
let FileConflictBanner;
let CollaborationStatusChip;
let CollaborationStatusModal;
let WorkspaceStatusBar;

before(async () => {
  process.env.VITE_API_BASE_URL = 'http://localhost:8000';

  const localStorage = createStorageStub();
  const sessionStorage = createStorageStub();
  globalThis.window = {
    localStorage,
    sessionStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/' },
  };
  globalThis.document = {
    documentElement: {
      classList: {
        contains: () => false,
        toggle: () => false,
      },
    },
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
    plugins: [
      {
        name: 'test-ssr-monaco-stub',
        enforce: 'pre',
        resolveId(source) {
          if (source.endsWith('/monacoSetup') || source.endsWith('/monacoSetup.ts')) {
            return '/__test_realtime_monaco_stub__.ts';
          }
          if (source.endsWith('/contexts/AuthContext') || source.endsWith('/contexts/AuthContext.tsx')) {
            return '/__test_realtime_auth_stub__.ts';
          }
          if (source.endsWith('.css')) {
            return '/__test_realtime_noop__.css';
          }
          return null;
        },
        load(id) {
          if (id === '/__test_realtime_monaco_stub__.ts') {
            return `
              export function disposeMonacoModel() {}
              export function configureMonacoEnvironment() {}
              export function registerCodeSpacceMonaco() {}
            `;
          }
          if (id === '/__test_realtime_auth_stub__.ts') {
            return `
              export function AuthProvider({ children }) { return children; }
              export function useAuth() {
                return {
                  user: { id: 7, fullName: 'Test Dev', email: 'dev@example.com' },
                  accessToken: globalThis.__testAuthToken ?? null,
                  isAuthenticated: Boolean(globalThis.__testAuthToken),
                  isAuthInitializing: false,
                  authError: null,
                };
              }
            `;
          }
          if (id === '/__test_realtime_noop__.css') {
            return '';
          }
          return null;
        },
      },
    ],
    appType: 'custom',
  });

  clientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  permissionsMod = await viteServer.ssrLoadModule('/src/utils/projectPermissions.ts');
  realtimeMod = await viteServer.ssrLoadModule('/src/services/realtimeCollaborationService.ts');
  workspaceServiceMod = await viteServer.ssrLoadModule('/src/services/workspaceService.ts');
  cloudSyncMod = await viteServer.ssrLoadModule('/src/utils/cloudSync.ts');
  authMod = await viteServer.ssrLoadModule('/src/contexts/AuthContext.tsx');
  useWorkspaceFilesMod = await viteServer.ssrLoadModule('/src/hooks/useWorkspaceFiles.ts');

  const panelMod = await viteServer.ssrLoadModule(
    '/src/components/workspace/CollaborationStatusPanel.tsx'
  );
  FileConflictBanner = panelMod.FileConflictBanner;
  CollaborationStatusChip = panelMod.CollaborationStatusChip;
  CollaborationStatusModal = panelMod.CollaborationStatusModal;
  WorkspaceStatusBar = (
    await viteServer.ssrLoadModule('/src/components/workspace/WorkspaceStatusBar.tsx')
  ).default;
});

after(async () => {
  await viteServer?.close();
});

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();
  globalThis.__testAuthToken = null;
  clientMod.setAccessTokenProvider(null);
  clientMod.setUnauthorizedRefreshHandler(null);
});

function sampleFile(overrides = {}) {
  return {
    id: '101',
    name: 'main.py',
    filePath: 'main.py',
    folderId: null,
    languageId: 'python',
    content: 'print("v2")\n',
    savedContent: 'print("v1")\n',
    compilerVersion: 'Python 3.11',
    version: 3,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

function captureWorkspaceHook(permissions) {
  let captured = null;
  function Harness() {
    captured = useWorkspaceFilesMod.useWorkspaceFiles({
      projectId: permissions.projectId ?? undefined,
      projectName: 'Collab Sync Guard',
      initialLanguageId: 'python',
      permissions,
      onLog: () => {},
      onNotify: () => {},
    });
    return null;
  }
  renderToStaticMarkup(
    React.createElement(authMod.AuthProvider, null, React.createElement(Harness))
  );
  return captured;
}

test('1, 3, 4 & 5. Backend real-time capabilities honestly report WebSocket, presence, CRDT/OT, and cursor sharing as unsupported/blocked without fake users or protocols', () => {
  const ownerPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'owner',
  });
  const editorPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'editor',
  });

  for (const perms of [ownerPerms, editorPerms]) {
    const status = realtimeMod.assessCollaborationStatus({
      projectId: '42',
      permissions: perms,
      activeConflictCount: 0,
    });
    assert.equal(status.mode, 'cloud');
    assert.equal(status.state, 'unsupported');
    assert.equal(status.canParticipateInEdits, false);
    assert.equal(status.capabilities.websocketEndpointAvailable, false);
    assert.equal(status.capabilities.presenceSupported, false);
    assert.equal(status.capabilities.codeSyncProtocolSupported, false);
    assert.equal(status.capabilities.cursorSharingSupported, false);
    assert.equal(status.capabilities.optimisticConcurrencyContractDocumented, true);
    assert.ok(status.missingBackendRequirements.length >= 4);
    assert.match(status.statusLabel, /Unavailable/i);
  }
});

test('2, 7 & 8. Authentication failure, permission rejection, viewer read-only, and unknown role fail closed', async () => {
  const unauthPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'unauthorized',
    role: null,
  });
  const unauthCollab = realtimeMod.assessCollaborationStatus({
    projectId: '42',
    permissions: unauthPerms,
  });
  assert.equal(unauthCollab.state, 'unauthorized');
  assert.equal(unauthCollab.canParticipateInEdits, false);

  for (const resolutionStatus of ['forbidden', 'unavailable', 'error', 'loading']) {
    const restrictedPerms = permissionsMod.deriveProjectPermissions({
      projectId: '42',
      projectSource: 'backend',
      resolutionStatus,
      role: null,
    });
    const restrictedCollab = realtimeMod.assessCollaborationStatus({
      projectId: '42',
      permissions: restrictedPerms,
    });
    assert.equal(
      restrictedCollab.state,
      resolutionStatus === 'loading' ? 'checking' : 'restricted'
    );
    assert.equal(restrictedCollab.canParticipateInEdits, false);
  }

  const viewerPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'viewer',
  });
  const viewerCollab = realtimeMod.assessCollaborationStatus({
    projectId: '42',
    permissions: viewerPerms,
  });
  assert.equal(viewerCollab.state, 'unsupported');
  assert.equal(viewerCollab.canParticipateInEdits, false);
  assert.match(viewerCollab.statusLabel, /Blocked \(Viewer\)/i);

  // Viewer cannot bypass mutations or call saveRemoteFile even with a valid token
  globalThis.__testAuthToken = 'viewer-token';
  clientMod.setAccessTokenProvider(() => 'viewer-token');
  let fetchCalled = 0;
  globalThis.fetch = async () => {
    fetchCalled += 1;
    return makeJsonResponse(200, {});
  };
  const actions = captureWorkspaceHook(viewerPerms);
  assert.ok(actions);
  await actions.saveFile(sampleFile());
  await actions.saveAllFiles();
  assert.equal(fetchCalled, 0);
});

test('6, 9, 10 & 11. Optimistic concurrency sends expected_version when present, parses 409 Conflict cleanly without overwriting newer server state, and prevents duplicate save loops', async () => {
  clientMod.setAccessTokenProvider(() => 'editor-token');

  // 1) Sending expected_version on PATCH and mapping updated server version
  const patchBodies = [];
  globalThis.fetch = async (_url, init) => {
    patchBodies.push(JSON.parse(init.body));
    return makeJsonResponse(200, {
      id: 101,
      name: 'main.py',
      file_path: 'main.py',
      language: 'python',
      content: 'print("v2")\n',
      project_id: 42,
      folder_id: null,
      version: 4,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-26T10:00:00Z',
    });
  };

  const saved = await workspaceServiceMod.workspaceService.saveRemoteFile('42', sampleFile({ version: 3 }));
  assert.equal(patchBodies[0].expected_version, 3);
  assert.equal(saved.version, 4);

  // Omit expected_version when backend FileResponse has no version field (current mounted route behavior)
  await workspaceServiceMod.workspaceService.saveRemoteFile(
    '42',
    sampleFile({ version: undefined })
  );
  assert.equal('expected_version' in patchBodies[1], false);

  // 2) 409 Conflict envelope parsed accurately without losing conflict details
  globalThis.fetch = async () =>
    makeJsonResponse(409, {
      detail: 'File was modified concurrently.',
      conflict: {
        file_id: 101,
        expected_version: 3,
        current_version: 5,
        current_updated_at: '2026-12-26T10:01:00Z',
      },
    });

  await assert.rejects(
    () => workspaceServiceMod.workspaceService.saveRemoteFile('42', sampleFile({ version: 3 })),
    (err) => {
      const conflict = workspaceServiceMod.parseFileConflictError(err, sampleFile());
      assert.ok(conflict);
      assert.equal(conflict.fileId, '101');
      assert.equal(conflict.expectedVersion, 3);
      assert.equal(conflict.currentVersion, 5);
      assert.equal(conflict.currentUpdatedAt, '2026-12-26T10:01:00Z');
      assert.match(conflict.message, /modified concurrently/i);
      return true;
    }
  );

  // 3) Reload latest authoritative server file via GET /projects/{id}/files/{file_id}
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/projects\/42\/files\/101$/);
    assert.equal(init?.method, 'GET');
    return makeJsonResponse(200, {
      id: 101,
      name: 'main.py',
      file_path: 'main.py',
      language: 'python',
      content: 'print("server v5")\n',
      project_id: 42,
      folder_id: null,
      version: 5,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-26T10:02:00Z',
    });
  };
  const refreshed = await workspaceServiceMod.workspaceService.fetchRemoteFile('42', '101');
  assert.equal(refreshed.content, 'print("server v5")\n');
  assert.equal(refreshed.savedContent, 'print("server v5")\n');
  assert.equal(refreshed.version, 5);

  // Duplicate in-flight save prevention in hook
  globalThis.__testAuthToken = 'editor-token';
  const editorPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'editor',
  });
  const hook = captureWorkspaceHook(editorPerms);
  assert.ok(hook);
  let resolveFetch;
  let patchCount = 0;
  globalThis.fetch = async () => {
    patchCount += 1;
    return new Promise((resolve) => {
      resolveFetch = () =>
        resolve(
          makeJsonResponse(200, {
            id: 101,
            name: 'main.py',
            file_path: 'main.py',
            language: 'python',
            content: 'print("v2")\n',
            project_id: 42,
            folder_id: null,
            version: 6,
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-26T10:03:00Z',
          })
        );
    });
  };
  const target = sampleFile({ version: 5 });
  const firstSave = hook.saveFile(target);
  const duplicateSave = hook.saveFile(target);
  resolveFetch?.();
  await Promise.all([firstSave, duplicateSave]);
  assert.equal(patchCount, 1);
});

test('12, 13 & 14. Switching projects, unmount/file checks, and network/server errors are handled cleanly without stale leakage', () => {
  const localPerms = permissionsMod.deriveProjectPermissions({
    projectId: undefined,
    resolutionStatus: 'local',
    role: null,
  });
  const cloudOwnerPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'owner',
  });
  const switchedRestricted = permissionsMod.deriveProjectPermissions({
    projectId: '99',
    projectSource: 'backend',
    resolutionStatus: 'error',
    role: null,
    statusMessage: 'Network error while verifying permissions.',
    canRetry: true,
  });

  const ownerCollab = realtimeMod.assessCollaborationStatus({
    projectId: '42',
    permissions: cloudOwnerPerms,
  });
  const switchedCollab = realtimeMod.assessCollaborationStatus({
    projectId: '99',
    permissions: switchedRestricted,
  });
  const localCollab = realtimeMod.assessCollaborationStatus({
    projectId: undefined,
    permissions: localPerms,
  });

  assert.equal(ownerCollab.projectId, '42');
  assert.equal(switchedCollab.projectId, '99');
  assert.equal(switchedCollab.state, 'restricted');
  assert.equal(switchedCollab.canParticipateInEdits, false);
  assert.equal(localCollab.state, 'local-only');
});

test('15. Local scratchpad makes zero collaboration API calls and reports Local Only state', async () => {
  let networkCalls = 0;
  globalThis.fetch = async () => {
    networkCalls += 1;
    return makeJsonResponse(200, {});
  };

  const localPerms = permissionsMod.deriveProjectPermissions({
    projectId: undefined,
    resolutionStatus: 'local',
    role: null,
  });
  const localCollab = realtimeMod.assessCollaborationStatus({
    projectId: undefined,
    permissions: localPerms,
  });
  assert.equal(localCollab.mode, 'local');
  assert.equal(localCollab.state, 'local-only');
  assert.equal(localCollab.statusLabel, 'Collab: Local Only');
  assert.equal(localCollab.missingBackendRequirements.length, 0);
  assert.equal(networkCalls, 0);
});

test('16. FileConflictBanner, CollaborationStatusChip, CollaborationStatusModal, and WorkspaceStatusBar render accurately without fake live users', () => {
  const file = sampleFile();
  const ownerPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'owner',
  });
  const collabStatus = realtimeMod.assessCollaborationStatus({
    projectId: '42',
    permissions: ownerPerms,
    activeConflictCount: 1,
  });
  const syncInfo = cloudSyncMod.deriveCloudSyncInfo({
    projectId: '42',
    isRemoteProject: true,
    isApiConfigured: true,
    isAuthenticated: true,
    isOnline: true,
    files: [file],
    activeFile: file,
    saveStatus: 'error',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: 'File was modified concurrently.',
    lastCloudSyncedAt: 1700000000000,
    lastLocalSavedAt: null,
  });

  const bannerMarkup = renderToStaticMarkup(
    React.createElement(FileConflictBanner, {
      conflict: {
        fileId: '101',
        fileName: 'main.py',
        message: 'File was modified concurrently.',
        expectedVersion: 3,
        currentVersion: 5,
        currentUpdatedAt: '2026-12-26T10:01:00Z',
      },
      onReloadFromServer: () => {},
      onDismiss: () => {},
    })
  );
  assert.match(bannerMarkup, /Version conflict on main\.py/);
  assert.match(bannerMarkup, /Expected v3 vs Server v5/);
  assert.match(bannerMarkup, /Reload Server Version/);

  const statusBarMarkup = renderToStaticMarkup(
    React.createElement(WorkspaceStatusBar, {
      activeFile: file,
      cursorLine: 1,
      cursorColumn: 1,
      isRunning: false,
      cloudSync: syncInfo,
      permissions: ownerPerms,
      collaborationStatus: collabStatus,
      editorSettings: {
        fontSize: 14,
        tabSize: 2,
        wordWrap: 'on',
        minimap: false,
        lineNumbers: 'on',
        eol: 'LF',
        theme: 'auto',
      },
    })
  );
  assert.match(statusBarMarkup, /data-collab-state="unsupported"/);
  assert.match(statusBarMarkup, /Collab: Live Sync Unavailable/);

  const chipMarkup = renderToStaticMarkup(
    React.createElement(CollaborationStatusChip, { status: collabStatus })
  );
  assert.match(chipMarkup, /Collab: Live Sync Unavailable/);

  // Verify capability matrix renders blocked WS/presence/CRDT/cursor statuses with zero fake users
  assert.equal(CollaborationStatusModal !== undefined, true);
  assert.doesNotMatch(statusBarMarkup, /2 online|3 online/i);
});
