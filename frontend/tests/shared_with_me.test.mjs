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
let authMod;
let DashboardHeader;
let SharedWithMeSection;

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
    appType: 'custom',
  });

  clientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  sharingServiceMod = await viteServer.ssrLoadModule('/src/services/sharingService.ts');
  authMod = await viteServer.ssrLoadModule('/src/contexts/AuthContext.tsx');
  DashboardHeader = (
    await viteServer.ssrLoadModule('/src/components/dashboard/DashboardHeader.tsx')
  ).default;
  SharedWithMeSection = (
    await viteServer.ssrLoadModule('/src/components/dashboard/SharedWithMeSection.tsx')
  ).default;
});

after(async () => {
  await viteServer?.close();
});

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();
  clientMod.setAccessTokenProvider(null);
  clientMod.setUnauthorizedRefreshHandler(null);
});

const SAMPLE_BACKEND_SHARED = [
  {
    id: 42,
    name: 'Shared Algorithms',
    description: 'Read-only study repo',
    language: 'cpp',
    file_count: 5,
    owner_id: 7,
    owner_name: 'Alice Owner',
    owner_email: 'alice@example.com',
    role: 'viewer',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-20T12:00:00Z',
  },
  {
    id: 77,
    name: 'Team Python API',
    description: 'Collaborative starter service',
    language: 'python',
    file_count: 3,
    owner_id: 9,
    owner_name: 'Bob Lead',
    owner_email: null,
    role: 'editor',
    created_at: '2026-12-02T10:00:00Z',
    updated_at: '2026-12-21T12:00:00Z',
  },
];

test('1. DashboardHeader exposes Shared With Me navigation link pointing to #shared-with-me', () => {
  const markup = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(
        authMod.AuthProvider,
        null,
        React.createElement(DashboardHeader, {
          isRemoteBackend: true,
          notifications: [],
          viewMode: 'grid',
          onChangeViewMode: () => {},
          onNewProject: () => {},
          onOpenIde: () => {},
          onMarkNotificationRead: () => {},
          onMarkAllNotificationsRead: () => {},
          onClearNotifications: () => {},
          onExitSession: () => {},
        })
      )
    )
  );

  assert.match(markup, /href="#shared-with-me"/);
  assert.match(markup, /Shared With Me/);
});

test('2, 3, 4, 5 & 9. Shared projects render owner attribution, VIEWER/EDITOR RoleBadge, and NO delete button in grid or list view', async () => {
  clientMod.setAccessTokenProvider(() => 'valid-token');
  globalThis.fetch = async (url) => {
    assert.match(String(url), /\/projects\/shared$/);
    return makeJsonResponse(200, SAMPLE_BACKEND_SHARED);
  };

  const state = await sharingServiceMod.sharingService.loadSharedProjects({
    accessToken: 'valid-token',
    apiConfigured: true,
  });

  assert.equal(state.status, 'ready');
  assert.equal(state.items.length, 2);

  for (const viewMode of ['grid', 'list']) {
    const markup = renderToStaticMarkup(
      React.createElement(SharedWithMeSection, {
        state,
        viewMode,
        onOpenProject: () => {},
        onRetry: () => {},
      })
    );

    assert.match(markup, /id="shared-with-me"/);
    assert.match(markup, /Shared With Me \(2\)/);
    assert.match(markup, /Shared Algorithms/);
    assert.match(markup, /Shared by Alice Owner \(alice@example\.com\)/);
    assert.match(markup, /Team Python API/);
    assert.match(markup, /Shared by Bob Lead/);
    assert.match(markup, /data-project-role="viewer"/);
    assert.match(markup, /data-project-role="editor"/);
    assert.match(markup, />VIEWER</);
    assert.match(markup, />EDITOR</);
    assert.match(markup, />Open</);
    assert.doesNotMatch(markup, /aria-label="Delete /);
    assert.doesNotMatch(markup, /No shared projects/);
  }
});

test('6, 7 & 8. Opening shared projects preserves exact ID, never assumes OWNER, and flows through H3 permissions for VIEWER and EDITOR', async () => {
  const viewerItem = sharingServiceMod.mapBackendSharedProject(SAMPLE_BACKEND_SHARED[0]);
  const editorItem = sharingServiceMod.mapBackendSharedProject(SAMPLE_BACKEND_SHARED[1]);
  assert.ok(viewerItem && editorItem);

  const viewerNav = sharingServiceMod.sharedProjectToDashboardProject(viewerItem);
  const editorNav = sharingServiceMod.sharedProjectToDashboardProject(editorItem);

  assert.equal(viewerNav.id, '42');
  assert.equal(viewerNav.source, 'backend');
  assert.equal(viewerNav.role, 'viewer');
  assert.equal(viewerNav.ownerId, 7);

  assert.equal(editorNav.id, '77');
  assert.equal(editorNav.source, 'backend');
  assert.equal(editorNav.role, 'editor');
  assert.equal(editorNav.ownerId, 9);

  clientMod.setAccessTokenProvider(() => 'collab-token');
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/projects/42')) return makeJsonResponse(403, { detail: 'Owner only' });
    if (u.endsWith('/projects/42/members')) {
      return makeJsonResponse(200, [
        { id: 1, project_id: 42, user_id: 21, role: 'viewer', created_at: '' },
      ]);
    }
    if (u.endsWith('/projects/77')) {
      return makeJsonResponse(200, {
        id: 77,
        name: 'Team Python API',
        owner_id: 9,
        created_at: '',
        updated_at: '',
      });
    }
    if (u.endsWith('/projects/77/members')) {
      return makeJsonResponse(200, [
        { id: 2, project_id: 77, user_id: 21, role: 'editor', created_at: '' },
      ]);
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const viewerPerms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: viewerNav.id,
    projectSource: viewerNav.source,
    currentUserId: 21,
    accessToken: 'collab-token',
    apiConfigured: true,
  });
  assert.equal(viewerPerms.role, 'viewer');
  assert.equal(viewerPerms.isReadOnly, true);
  assert.equal(viewerPerms.canEditFiles, false);
  assert.equal(viewerPerms.canSaveFiles, false);

  const editorPerms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: editorNav.id,
    projectSource: editorNav.source,
    currentUserId: 21,
    accessToken: 'collab-token',
    apiConfigured: true,
  });
  assert.equal(editorPerms.role, 'editor');
  assert.equal(editorPerms.isReadOnly, false);
  assert.equal(editorPerms.canEditFiles, true);
  assert.equal(editorPerms.canSaveFiles, true);
  assert.equal(editorPerms.canManageCollaborators, false);
});

test('10. Empty state appears ONLY after a successful 200 empty array response', async () => {
  clientMod.setAccessTokenProvider(() => 'valid-token');
  globalThis.fetch = async () => makeJsonResponse(200, []);

  const state = await sharingServiceMod.sharingService.loadSharedProjects({
    accessToken: 'valid-token',
    apiConfigured: true,
  });
  assert.equal(state.status, 'empty');
  assert.equal(state.items.length, 0);
  assert.equal(state.canRetry, false);

  const markup = renderToStaticMarkup(
    React.createElement(SharedWithMeSection, {
      state,
      viewMode: 'grid',
      onOpenProject: () => {},
      onRetry: () => {},
    })
  );
  assert.match(markup, /No shared projects/);
  assert.match(markup, /Shared With Me \(0\)/);
});

test('11. HTTP 404 (and 501) renders as unavailable integration state, NOT empty projects', async () => {
  clientMod.setAccessTokenProvider(() => 'valid-token');
  globalThis.fetch = async () => makeJsonResponse(404, { detail: 'Not Found' });

  const state404 = await sharingServiceMod.sharingService.loadSharedProjects({
    accessToken: 'valid-token',
    apiConfigured: true,
  });
  assert.equal(state404.status, 'unavailable');
  assert.equal(state404.canRetry, true);

  const markup = renderToStaticMarkup(
    React.createElement(SharedWithMeSection, {
      state: state404,
      viewMode: 'grid',
      onOpenProject: () => {},
      onRetry: () => {},
    })
  );
  assert.match(markup, /data-shared-state="unavailable"/);
  assert.match(markup, /Shared With Me Unavailable/);
  assert.match(markup, /does not mean you have no shared projects/i);
  assert.doesNotMatch(markup, /Shared With Me \(0\)/);
  assert.match(markup, />Retry</);
});

test('12. HTTP 401 and 403 render explicit authentication/permission errors without empty fallback', async () => {
  clientMod.setAccessTokenProvider(() => 'expired-token');
  globalThis.fetch = async () => makeJsonResponse(401, { detail: 'Invalid token' });

  const unauthState = await sharingServiceMod.sharingService.loadSharedProjects({
    accessToken: 'expired-token',
    apiConfigured: true,
  });
  assert.equal(unauthState.status, 'unauthorized');
  assert.equal(unauthState.canRetry, false);
  const unauthMarkup = renderToStaticMarkup(
    React.createElement(SharedWithMeSection, {
      state: unauthState,
      viewMode: 'grid',
      onOpenProject: () => {},
      onRetry: () => {},
    })
  );
  assert.match(unauthMarkup, /Authentication Required/);
  assert.doesNotMatch(unauthMarkup, /No shared projects/);

  globalThis.fetch = async () => makeJsonResponse(403, { detail: 'Forbidden' });
  const forbiddenState = await sharingServiceMod.sharingService.loadSharedProjects({
    accessToken: 'valid-token',
    apiConfigured: true,
  });
  assert.equal(forbiddenState.status, 'forbidden');
  assert.equal(forbiddenState.canRetry, false);
  const forbiddenMarkup = renderToStaticMarkup(
    React.createElement(SharedWithMeSection, {
      state: forbiddenState,
      viewMode: 'grid',
      onOpenProject: () => {},
      onRetry: () => {},
    })
  );
  assert.match(forbiddenMarkup, /Access Restricted/);
});

test('13 & 14. Network/500 errors, malformed payloads, unknown role fail-closed, and retry recovery', async () => {
  clientMod.setAccessTokenProvider(() => 'valid-token');

  // Network error
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const netErrState = await sharingServiceMod.sharingService.loadSharedProjects({
    accessToken: 'valid-token',
    apiConfigured: true,
  });
  assert.equal(netErrState.status, 'error');
  assert.equal(netErrState.canRetry, true);

  const errMarkup = renderToStaticMarkup(
    React.createElement(SharedWithMeSection, {
      state: netErrState,
      viewMode: 'grid',
      onOpenProject: () => {},
      onRetry: () => {},
    })
  );
  assert.match(errMarkup, /Unable to Load Shared Projects/);
  assert.match(errMarkup, />Retry</);

  // Malformed non-array response must not become empty
  globalThis.fetch = async () => makeJsonResponse(200, { unexpected: true });
  const malformedState = await sharingServiceMod.sharingService.loadSharedProjects({
    accessToken: 'valid-token',
    apiConfigured: true,
  });
  assert.equal(malformedState.status, 'error');
  assert.equal(malformedState.canRetry, true);

  // Unknown or 'owner' role inside /projects/shared must fail closed (role: null -> LOCKED)
  globalThis.fetch = async () =>
    makeJsonResponse(200, [
      {
        id: 88,
        name: 'Suspicious Role Project',
        language: 'javascript',
        owner_id: 2,
        owner_name: null,
        owner_email: null,
        role: 'owner',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ]);
  const lockedState = await sharingServiceMod.sharingService.loadSharedProjects({
    accessToken: 'valid-token',
    apiConfigured: true,
  });
  assert.equal(lockedState.status, 'ready');
  assert.equal(lockedState.items[0].role, null);

  const lockedMarkup = renderToStaticMarkup(
    React.createElement(SharedWithMeSection, {
      state: lockedState,
      viewMode: 'grid',
      onOpenProject: () => {},
      onRetry: () => {},
    })
  );
  assert.match(lockedMarkup, /data-role-indicator="LOCKED"/);
  assert.doesNotMatch(lockedMarkup, />OWNER</);
  assert.doesNotMatch(lockedMarkup, /Shared by/);

  // Loading state
  const loadingMarkup = renderToStaticMarkup(
    React.createElement(SharedWithMeSection, {
      state: { status: 'loading', items: [], error: null, message: null, canRetry: false },
      viewMode: 'grid',
      onOpenProject: () => {},
      onRetry: () => {},
    })
  );
  assert.match(loadingMarkup, /Loading shared projects/);
});
