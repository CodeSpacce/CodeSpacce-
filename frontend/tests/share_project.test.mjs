import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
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
let sharingServiceMod;
let cloudSyncMod;
let workspaceUtilsMod;
let authContextMod;
let ShareProjectContent;
let WorkspaceHeader;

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
  sharingServiceMod = await viteServer.ssrLoadModule('/src/services/sharingService.ts');
  cloudSyncMod = await viteServer.ssrLoadModule('/src/utils/cloudSync.ts');
  workspaceUtilsMod = await viteServer.ssrLoadModule('/src/utils/workspace.ts');
  authContextMod = await viteServer.ssrLoadModule('/src/contexts/AuthContext.tsx');
  ({ ShareProjectContent } = await viteServer.ssrLoadModule(
    '/src/components/workspace/ShareProjectModal.tsx'
  ));
  ({ default: WorkspaceHeader } = await viteServer.ssrLoadModule(
    '/src/components/workspace/WorkspaceHeader.tsx'
  ));
});

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();
  clientMod.setAccessTokenProvider(null);
  clientMod.setUnauthorizedRefreshHandler(null);
});

after(async () => {
  await viteServer?.close();
});

test('1. Local scratchpad and local-demo projects are blocked without calling backend sharing APIs', async () => {
  const { sharingService } = sharingServiceMod;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Backend should never be called for local projects');
  };

  const scratchpad = await sharingService.loadProjectSharingOverview({
    accessToken: 'token-abc',
    currentUserId: 1,
  });
  assert.equal(scratchpad.availability, 'local-only');
  assert.equal(scratchpad.isCloudProject, false);
  assert.equal(scratchpad.canRetry, false);
  assert.equal(fetchCalls, 0);

  const nonNumeric = await sharingService.loadProjectSharingOverview({
    projectId: 'proj-cpp-algorithms',
    projectName: 'Algorithms Sandbox',
    accessToken: 'token-abc',
    currentUserId: 1,
  });
  assert.equal(nonNumeric.availability, 'local-only');
  assert.equal(nonNumeric.projectName, 'Algorithms Sandbox');
  assert.equal(fetchCalls, 0);

  const localDemoNumeric = await sharingService.loadProjectSharingOverview({
    projectId: '42',
    projectName: 'Offline Demo',
    projectSource: 'local-demo',
    accessToken: 'token-abc',
    currentUserId: 1,
  });
  assert.equal(localDemoNumeric.availability, 'local-only');
  assert.equal(fetchCalls, 0);

  const html = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Quick Scratchpad',
      isCloudProject: false,
      overview: scratchpad,
      isLoading: false,
      onRetry: () => {},
    })
  );
  assert.match(html, /Local Scratchpad Project/);
  assert.match(html, /cannot be shared/);
  assert.match(html, /Collaborators are unavailable for local scratchpad projects/);
  assert.match(html, /Share links are unavailable for local scratchpad projects/);
});

test('2. Confirmed owner loads persisted project, empty states, and populated collaborators/share links without H2/H5 actions', async () => {
  const { sharingService } = sharingServiceMod;
  clientMod.setAccessTokenProvider(() => 'owner-jwt');

  const requestedUrls = [];
  globalThis.fetch = async (url, init = {}) => {
    requestedUrls.push(String(url));
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer owner-jwt');
    if (url === 'http://localhost:8000/projects/12') {
      return makeJsonResponse(200, {
        id: 12,
        name: 'Cloud Studio',
        description: 'Cloud workspace',
        owner_id: 7,
        created_at: '2026-12-25T02:00:00Z',
        updated_at: '2026-12-25T03:00:00Z',
      });
    }
    if (url === 'http://localhost:8000/projects/12/members') {
      return makeJsonResponse(200, []);
    }
    if (url === 'http://localhost:8000/projects/12/share-links') {
      return makeJsonResponse(200, []);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  // Omit projectOwnerId to verify backend owner_id lookup works cleanly first
  const emptyOverview = await sharingService.loadProjectSharingOverview({
    projectId: '12',
    currentUserId: 7,
    accessToken: 'owner-jwt',
  });
  assert.deepEqual(requestedUrls, [
    'http://localhost:8000/projects/12',
    'http://localhost:8000/projects/12/members',
    'http://localhost:8000/projects/12/share-links',
  ]);
  assert.equal(emptyOverview.availability, 'available');
  assert.equal(emptyOverview.projectName, 'Cloud Studio');
  assert.equal(emptyOverview.isOwner, true);
  assert.equal(emptyOverview.members.status, 'ready');
  assert.equal(emptyOverview.members.items.length, 0);
  assert.equal(emptyOverview.shareLinks.status, 'ready');
  assert.equal(emptyOverview.shareLinks.items.length, 0);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Cloud Studio',
      isCloudProject: true,
      overview: emptyOverview,
      isLoading: false,
      onRetry: () => {},
    })
  );
  assert.match(emptyHtml, /No collaborators have been added to this project yet/);
  assert.match(emptyHtml, /No share links have been created for this project yet/);

  // Populated members & share links
  globalThis.fetch = async (url) => {
    if (url === 'http://localhost:8000/projects/12/members') {
      return makeJsonResponse(200, [
        {
          id: 1,
          project_id: 12,
          user_id: 21,
          role: 'editor',
          user_email: 'ada@example.com',
          user_name: 'Ada Lovelace',
          invited_by: 7,
          created_at: '2026-12-25T03:10:00Z',
        },
      ]);
    }
    if (url === 'http://localhost:8000/projects/12/share-links') {
      return makeJsonResponse(200, [
        {
          id: 3,
          project_id: 12,
          permission: 'viewer',
          expires_at: null,
          revoked_at: null,
          single_use: true,
          redeemed_at: null,
          created_by: 7,
          created_at: '2026-12-25T03:15:00Z',
        },
      ]);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const populatedOverview = await sharingService.loadProjectSharingOverview({
    projectId: '12',
    projectName: 'Cloud Studio',
    projectSource: 'backend',
    projectOwnerId: 7,
    currentUserId: 7,
    accessToken: 'owner-jwt',
  });
  assert.equal(populatedOverview.members.items.length, 1);
  assert.equal(populatedOverview.shareLinks.items.length, 1);

  const populatedHtml = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Cloud Studio',
      isCloudProject: true,
      overview: populatedOverview,
      isLoading: false,
      onRetry: () => {},
    })
  );
  assert.match(populatedHtml, /Ada Lovelace/);
  assert.match(populatedHtml, /Access: editor/);
  assert.match(populatedHtml, /Share link #3 \(viewer\)/);
  assert.match(populatedHtml, /Active \(single-use\)/);
  // Ensure H2/H5 mutation controls are absent
  assert.doesNotMatch(populatedHtml, /Send Invite|Copy Link|Revoke Link/);
});

test('3. Non-owner and unresolved-owner sessions never call owner-only /share-links', async () => {
  const { sharingService } = sharingServiceMod;
  clientMod.setAccessTokenProvider(() => 'collab-jwt');

  const calledUrls = [];
  globalThis.fetch = async (url) => {
    calledUrls.push(String(url));
    if (url === 'http://localhost:8000/projects/18/members') {
      return makeJsonResponse(200, [
        {
          id: 5,
          project_id: 18,
          user_id: 99,
          role: 'viewer',
          user_email: 'viewer@example.com',
          user_name: 'Viewer User',
          invited_by: 1,
          created_at: '2026-12-25T03:00:00Z',
        },
      ]);
    }
    throw new Error(`Unexpected URL called for non-owner: ${url}`);
  };

  const nonOwner = await sharingService.loadProjectSharingOverview({
    projectId: '18',
    projectName: 'Shared Team Repo',
    projectSource: 'backend',
    projectOwnerId: 1,
    currentUserId: 99,
    accessToken: 'collab-jwt',
  });
  assert.deepEqual(calledUrls, ['http://localhost:8000/projects/18/members']);
  assert.equal(nonOwner.availability, 'restricted');
  assert.equal(nonOwner.isOwner, false);
  assert.equal(nonOwner.members.status, 'ready');
  assert.equal(nonOwner.shareLinks.status, 'role-restricted');

  const nonOwnerHtml = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Shared Team Repo',
      isCloudProject: true,
      overview: nonOwner,
      isLoading: false,
      onRetry: () => {},
    })
  );
  assert.match(nonOwnerHtml, /Share links can only be viewed or managed by the project owner/);

  // Unresolved ownership (project metadata returns 403, currentUserId unknown) must never assume owner
  const unresolvedUrls = [];
  globalThis.fetch = async (url) => {
    unresolvedUrls.push(String(url));
    if (url === 'http://localhost:8000/projects/18') {
      return makeJsonResponse(403, { detail: 'You do not have permission to access this project.' });
    }
    if (url === 'http://localhost:8000/projects/18/members') {
      return makeJsonResponse(200, []);
    }
    throw new Error(`Unexpected owner-only call: ${url}`);
  };

  const unresolved = await sharingService.loadProjectSharingOverview({
    projectId: '18',
    projectSource: 'backend',
    accessToken: 'collab-jwt',
  });
  assert.deepEqual(unresolvedUrls, [
    'http://localhost:8000/projects/18',
    'http://localhost:8000/projects/18/members',
  ]);
  assert.equal(unresolved.isOwner, null);
  assert.equal(unresolved.shareLinks.status, 'role-restricted');
});

test('4. Handles 401, 403 RBAC/permission, 404, 501, network error, loading state, and retry honestly', async () => {
  const { sharingService } = sharingServiceMod;

  // Missing token -> unauthorized without network calls
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return makeJsonResponse(200, []);
  };
  const missingToken = await sharingService.loadProjectSharingOverview({
    projectId: '20',
    projectName: 'Auth Check',
    projectOwnerId: 1,
    currentUserId: 1,
    accessToken: null,
  });
  assert.equal(calls, 0);
  assert.equal(missingToken.availability, 'unauthorized');

  // 401 Unauthorized on /members stops before /share-links
  clientMod.setAccessTokenProvider(() => 'expired-jwt');
  const seen401 = [];
  globalThis.fetch = async (url) => {
    seen401.push(String(url));
    return makeJsonResponse(401, { detail: 'Token expired.' });
  };
  const res401 = await sharingService.loadProjectSharingOverview({
    projectId: '20',
    projectName: 'Auth Check',
    projectOwnerId: 1,
    currentUserId: 1,
    accessToken: 'expired-jwt',
  });
  assert.deepEqual(seen401, ['http://localhost:8000/projects/20/members']);
  assert.equal(res401.availability, 'unauthorized');
  assert.equal(res401.members.error?.statusCode, 401);

  // 403 RBAC migration disabled (Dev 4 sharing_service exact response)
  clientMod.setAccessTokenProvider(() => 'valid-jwt');
  globalThis.fetch = async () =>
    makeJsonResponse(403, {
      detail: 'Project sharing and RBAC require Developer 2 database migration approval.',
    });
  const res403Rbac = await sharingService.loadProjectSharingOverview({
    projectId: '20',
    projectName: 'Migration Pending',
    projectOwnerId: 1,
    currentUserId: 1,
    accessToken: 'valid-jwt',
  });
  assert.equal(res403Rbac.availability, 'unavailable');
  assert.equal(res403Rbac.members.status, 'rbac-unavailable');
  assert.match(res403Rbac.statusMessage, /Developer 2 database migration approval/);

  // 403 Permission denied for caller
  globalThis.fetch = async () =>
    makeJsonResponse(403, {
      detail: 'You do not have permission to access this project.',
    });
  const res403Denied = await sharingService.loadProjectSharingOverview({
    projectId: '20',
    projectName: 'Restricted',
    projectOwnerId: 1,
    currentUserId: 1,
    accessToken: 'valid-jwt',
  });
  assert.equal(res403Denied.availability, 'restricted');
  assert.equal(res403Denied.members.status, 'forbidden');

  // 404 Not Found (unmounted sharing_router)
  globalThis.fetch = async () => makeJsonResponse(404, { detail: 'Not Found' });
  const res404 = await sharingService.loadProjectSharingOverview({
    projectId: '20',
    projectName: 'Unmounted',
    projectOwnerId: 1,
    currentUserId: 1,
    accessToken: 'valid-jwt',
  });
  assert.equal(res404.availability, 'unavailable');
  assert.equal(res404.members.error?.statusCode, 404);

  // 501 Not Implemented
  globalThis.fetch = async () =>
    makeJsonResponse(501, { detail: 'Sharing service is not implemented yet.' });
  const res501 = await sharingService.loadProjectSharingOverview({
    projectId: '20',
    projectName: 'Unimplemented',
    projectOwnerId: 1,
    currentUserId: 1,
    accessToken: 'valid-jwt',
  });
  assert.equal(res501.availability, 'unavailable');
  assert.equal(res501.members.error?.statusCode, 501);

  // Network error -> retry enabled, and subsequent retry succeeds
  let attempt = 0;
  globalThis.fetch = async (url) => {
    attempt += 1;
    if (attempt === 1) {
      throw new TypeError('Failed to fetch');
    }
    if (url === 'http://localhost:8000/projects/20/members') {
      return makeJsonResponse(200, []);
    }
    if (url === 'http://localhost:8000/projects/20/share-links') {
      return makeJsonResponse(200, []);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const netErr = await sharingService.loadProjectSharingOverview({
    projectId: '20',
    projectName: 'Retryable',
    projectOwnerId: 1,
    currentUserId: 1,
    accessToken: 'valid-jwt',
  });
  assert.equal(netErr.availability, 'error');
  assert.equal(netErr.canRetry, true);
  assert.equal(netErr.members.error?.kind, 'network-error');

  const errorHtml = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Retryable',
      isCloudProject: true,
      overview: netErr,
      isLoading: false,
      onRetry: () => {},
    })
  );
  assert.match(errorHtml, /Sharing Service Unreachable/);
  assert.match(errorHtml, />Retry</);

  const retried = await sharingService.loadProjectSharingOverview({
    projectId: '20',
    projectName: 'Retryable',
    projectOwnerId: 1,
    currentUserId: 1,
    accessToken: 'valid-jwt',
  });
  assert.equal(retried.availability, 'available');
  assert.equal(retried.canRetry, false);

  // Loading spinner SSR state
  const loadingHtml = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Retryable',
      isCloudProject: true,
      overview: null,
      isLoading: true,
      onRetry: () => {},
    })
  );
  assert.match(loadingHtml, /Loading project sharing status/);
});

test('5. WorkspaceHeader exposes Share action alongside existing Workspace controls without regression', () => {
  const { deriveCloudSyncInfo } = cloudSyncMod;
  const { DEFAULT_WORKSPACE_PREFERENCES } = workspaceUtilsMod;
  const { AuthProvider } = authContextMod;

  const prevDocument = globalThis.document;
  globalThis.document = {
    documentElement: {
      classList: {
        contains: () => false,
        toggle: () => {},
      },
    },
  };

  try {
    const cloudSync = deriveCloudSyncInfo({
      isRemoteMode: true,
      isRemoteLoading: false,
      isRemoteMutating: false,
      isOnline: true,
      hasApiConfigured: true,
      hasAccessToken: true,
      remoteLoadError: null,
      syncError: null,
      lastCloudSyncedAt: Date.now(),
      lastLocalSavedAt: null,
      files: [],
    });

    const headerHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          AuthProvider,
          null,
          React.createElement(WorkspaceHeader, {
            projectName: 'Cloud Studio',
            activeFileName: 'main.cpp',
            cloudSync,
            preferences: DEFAULT_WORKSPACE_PREFERENCES,
            isAiOpen: false,
            notifications: [],
            onNewFile: () => {},
            onNewFolder: () => {},
            onUploadFiles: () => {},
            onMoveFile: () => {},
            canMoveFile: true,
            onOpenLocalFile: () => {},
            onSaveFile: () => {},
            onSaveAllFiles: () => {},
            onSaveAsFile: () => {},
            onReopenClosedTab: () => {},
            canReopenClosedTab: false,
            onDownloadFile: () => {},
            onExportProjectZip: () => {},
            isExportingZip: false,
            onShareProject: () => {},
            onOpenDashboard: () => {},
            onToggleExplorer: () => {},
            onToggleCompiler: () => {},
            onToggleTerminal: () => {},
            onToggleAi: () => {},
            onToggleExpandEditor: () => {},
            onResetLayout: () => {},
            onOpenSettings: () => {},
            onOpenShortcuts: () => {},
            onOpenCommandPalette: () => {},
            onOpenProfileModal: () => {},
            onMarkAllNotificationsRead: () => {},
          })
        )
      )
    );

    assert.match(headerHtml, /aria-label="Share project"/);
    assert.match(headerHtml, />Share</);
    assert.match(headerHtml, /Code.*Spacce/);
    assert.match(headerHtml, /Cloud Studio/);
    // Ensure H3 workspace role badges were not injected
    assert.doesNotMatch(headerHtml, /Read-only|Viewer Badge/);
  } finally {
    if (prevDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
    }
  }
});
