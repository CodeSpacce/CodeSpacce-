import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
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
let activityServiceMod;
let ActivityPage;
let AchievementsPage;
let ActivityRail;
let DashboardHeader;
let AuthProvider;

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
  activityServiceMod = await viteServer.ssrLoadModule('/src/services/activityService.ts');
  ActivityPage = (await viteServer.ssrLoadModule('/src/pages/Activity.tsx')).default;
  AchievementsPage = (await viteServer.ssrLoadModule('/src/pages/Achievements.tsx')).default;
  ActivityRail = (await viteServer.ssrLoadModule('/src/components/workspace/ActivityRail.tsx')).default;
  DashboardHeader = (
    await viteServer.ssrLoadModule('/src/components/dashboard/DashboardHeader.tsx')
  ).default;
  AuthProvider = (await viteServer.ssrLoadModule('/src/contexts/AuthContext.tsx')).AuthProvider;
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

test('1. deriveAchievementsFromTelemetry computes progress strictly from real projects and events without fake unlocks', () => {
  const { deriveAchievementsFromTelemetry } = activityServiceMod;

  const emptyMilestones = deriveAchievementsFromTelemetry([], []);
  assert.equal(emptyMilestones.length, 6);
  assert.ok(emptyMilestones.every((m) => m.unlocked === false && m.current === 0));

  const realMilestones = deriveAchievementsFromTelemetry(
    [
      {
        id: '1',
        name: 'App C++',
        description: '',
        languageId: 'cpp',
        fileCount: 1,
        createdAt: 1,
        updatedAt: 1,
        lastOpenedAt: 1,
        isDemo: false,
        entryFileName: 'main.cpp',
      },
      {
        id: '2',
        name: 'Py Tool',
        description: '',
        languageId: 'python',
        fileCount: 1,
        createdAt: 1,
        updatedAt: 1,
        lastOpenedAt: 1,
        isDemo: false,
        entryFileName: 'main.py',
      },
    ],
    [
      {
        id: 'a1',
        type: 'code_executed',
        projectName: 'App C++',
        languageId: 'cpp',
        summary: 'Executed main.cpp',
        timestamp: 2,
      },
      {
        id: 'a2',
        type: 'file_saved',
        projectName: 'Go Tool',
        languageId: 'go',
        summary: 'Saved main.go',
        timestamp: 3,
      },
    ]
  );

  const byId = Object.fromEntries(realMilestones.map((m) => [m.id, m]));
  assert.equal(byId['workspace-starter'].unlocked, true);
  assert.equal(byId['first-execution'].unlocked, true);
  assert.equal(byId['polyglot-builder'].unlocked, true);
  assert.equal(byId['persistent-crafter'].current, 1);
  assert.equal(byId['persistent-crafter'].unlocked, false);
  assert.equal(byId['project-architect'].unlocked, false);
});

test('2. activityService probes /activity & /achievements honestly across 404 unavailable, 200 ready, and 401 unauthorized with session isolation', async () => {
  const { activityService } = activityServiceMod;
  const authHeaders = [];

  // Missing credentials must fail closed with 401 rather than using hardcoded defaults
  await assert.rejects(
    () => activityService.loadActivityFeed(null, null),
    (err) => err?.status === 401 && err?.code === 'UNAUTHORIZED'
  );
  await assert.rejects(
    () => activityService.loadAchievementsFeed('token-user-1', null),
    (err) => err?.status === 401 && err?.code === 'UNAUTHORIZED'
  );

  // HTTP 404 from /activity -> backend-unavailable (never fakes remote sync)
  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);
    authHeaders.push({
      url: target,
      auth: new Headers(init?.headers).get('Authorization'),
    });
    if (target.endsWith('/projects')) return makeJsonResponse(200, []);
    if (target.endsWith('/activity')) return makeJsonResponse(404, { detail: 'Not found' });
    if (target.endsWith('/achievements')) return makeJsonResponse(404, { detail: 'Not found' });
    return makeJsonResponse(200, []);
  };

  const actUnavailable = await activityService.loadActivityFeed('token-user-1', 1);
  assert.equal(actUnavailable.backendStatus, 'backend-unavailable');
  assert.match(actUnavailable.statusNote, /not mounted yet/i);
  assert.equal(actUnavailable.errorMessage, null);
  assert.ok(
    authHeaders.some(
      (h) => new URL(h.url, 'http://localhost').pathname === '/projects' && h.auth === 'Bearer token-user-1'
    )
  );
  assert.ok(authHeaders.some((h) => h.url.endsWith('/activity') && h.auth === 'Bearer token-user-1'));

  const achUnavailable = await activityService.loadAchievementsFeed('token-user-1', 1);
  assert.equal(achUnavailable.backendStatus, 'backend-unavailable');
  assert.equal(achUnavailable.summary.unlockedCount, 0);

  // HTTP 200 from /activity & /achievements -> backend-ready
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith('/projects')) return makeJsonResponse(200, []);
    if (target.endsWith('/activity')) {
      return makeJsonResponse(200, [
        {
          id: 11,
          type: 'code_executed',
          project_id: 5,
          project_name: 'Graph Lab',
          summary: 'Executed graph.cpp',
          created_at: '2026-12-27T04:00:00Z',
        },
      ]);
    }
    if (target.endsWith('/achievements')) {
      return makeJsonResponse(200, [
        {
          id: 'first-execution',
          title: 'First Execution',
          description: 'Ran code remotely',
          category: 'execution',
          current: 1,
          target: 1,
          unlocked: true,
        },
      ]);
    }
    return makeJsonResponse(200, []);
  };

  const actReady = await activityService.loadActivityFeed('token-user-1', 1);
  assert.equal(actReady.backendStatus, 'backend-ready');
  assert.equal(actReady.items.length, 1);
  assert.equal(actReady.items[0].projectName, 'Graph Lab');

  const achReady = await activityService.loadAchievementsFeed('token-user-1', 1);
  assert.equal(achReady.backendStatus, 'backend-ready');
  assert.equal(achReady.summary.unlockedCount, 1);

  // User-scoped cache isolation: user 1 activity must not leak into user 2's 404 fallback
  window.localStorage.setItem(
    'codespacce-dashboard-activity-v2:user-1',
    JSON.stringify([
      {
        id: 'secret-u1',
        type: 'project_opened',
        projectId: '1',
        projectName: 'User1Secret',
        languageId: 'python',
        summary: 'Opened User1Secret',
        timestamp: 1000,
        isDemo: false,
      },
    ])
  );
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (new URL(target, 'http://localhost').pathname === '/projects') return makeJsonResponse(200, []);
    if (target.endsWith('/activity')) return makeJsonResponse(404, { detail: 'Not found' });
    return makeJsonResponse(404, { detail: 'Not found' });
  };
  const user2Act = await activityService.loadActivityFeed('token-user-2', 2);
  assert.equal(user2Act.backendStatus, 'backend-unavailable');
  assert.equal(user2Act.items.length, 0);

  // HTTP 401 -> explicit unauthorized error
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (new URL(target, 'http://localhost').pathname === '/projects') return makeJsonResponse(200, []);
    if (target.endsWith('/activity')) return makeJsonResponse(401, { detail: 'Session expired' });
    return makeJsonResponse(401, { detail: 'Session expired' });
  };

  const actUnauthorized = await activityService.loadActivityFeed('token-user-1', 1);
  assert.equal(actUnauthorized.backendStatus, 'unauthorized');
  assert.ok(actUnauthorized.errorMessage);
});

test('3. Activity, Achievements, ActivityRail, and DashboardHeader render cleanly without placeholders', async () => {
  const activityHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      { initialEntries: ['/activity'] },
      React.createElement(AuthProvider, null, React.createElement(ActivityPage))
    )
  );
  assert.match(activityHtml, /Activity Timeline/);
  assert.match(activityHtml, /Filter activity/);
  assert.match(activityHtml, /Open IDE Workspace/);

  const achievementsHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      { initialEntries: ['/achievements'] },
      React.createElement(AuthProvider, null, React.createElement(AchievementsPage))
    )
  );
  assert.match(achievementsHtml, /Developer Achievements/);
  assert.match(achievementsHtml, /Unlocked Milestones/);

  const railHtml = renderToStaticMarkup(
    React.createElement(ActivityRail, {
      activeSection: 'workspace',
      isCollapsed: false,
      onSelectSection: () => {},
      onToggleCollapse: () => {},
    })
  );
  assert.match(railHtml, /aria-label="Activity"/);
  assert.match(railHtml, /aria-label="Achievements"/);
  assert.doesNotMatch(railHtml, /Backend API pending/);

  const headerHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(
        AuthProvider,
        null,
        React.createElement(DashboardHeader, {
          activeNav: 'activity',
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
  assert.match(headerHtml, /aria-current="page"[^>]*href="\/activity"/);
  assert.match(headerHtml, /href="\/achievements"/);

  const appSource = await fs.readFile(path.join(frontendRoot, 'src/App.tsx'), 'utf8');
  assert.match(appSource, /path="\/activity"/);
  assert.match(appSource, /path="\/achievements"/);

  const workspaceSource = await fs.readFile(path.join(frontendRoot, 'src/pages/Workspace.tsx'), 'utf8');
  assert.match(workspaceSource, /navigate\('\/activity'/);
  assert.match(workspaceSource, /navigate\('\/achievements'/);
  assert.doesNotMatch(workspaceSource, /PlaceholderDestinationModal/);
});
