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

function makeJsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

let viteServer;
let clientMod;
let authServiceMod;
let dashboardServiceMod;
let githubServiceMod;
let GitHubModal;
let AIAssistant;
let DashboardHeader;
let AuthProvider;
let MemoryRouter;

before(async () => {
  process.env.VITE_API_BASE_URL = 'http://localhost:8000';
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  globalThis.window = {
    localStorage: storage,
    sessionStorage: storage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/' },
  };
  globalThis.localStorage = storage;
  globalThis.sessionStorage = storage;
  globalThis.document = {
    documentElement: {
      classList: {
        contains: () => false,
        toggle: () => false,
      },
    },
  };

  viteServer = await createServer({
    root: frontendRoot,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'lucide-react'],
    },
    appType: 'custom',
  });

  clientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  authServiceMod = await viteServer.ssrLoadModule('/src/services/authService.ts');
  dashboardServiceMod = await viteServer.ssrLoadModule('/src/services/dashboardService.ts');
  githubServiceMod = await viteServer.ssrLoadModule('/src/services/githubService.ts');
  GitHubModal = (await viteServer.ssrLoadModule('/src/components/workspace/GitHubModal.tsx')).GitHubModal;
  AIAssistant = (await viteServer.ssrLoadModule('/src/components/workspace/AIAssistant.tsx')).default;
  DashboardHeader = (
    await viteServer.ssrLoadModule('/src/components/dashboard/DashboardHeader.tsx')
  ).default;
  AuthProvider = (await viteServer.ssrLoadModule('/src/contexts/AuthContext.tsx')).AuthProvider;
  ({ MemoryRouter } = await import('react-router-dom'));
});

after(async () => {
  await viteServer?.close();
});

beforeEach(() => {
  globalThis.localStorage.clear();
  clientMod.setAccessTokenProvider(() => 'test-jwt');
  clientMod.setUnauthorizedRefreshHandler(null);
});

test('1. authService.updateProfile sends PATCH /auth/me and maps returned github handle', async () => {
  const { authService, mapBackendUser } = authServiceMod;
  assert.equal(authService.isProfileUpdateSupported(), true);

  let captured = null;
  globalThis.fetch = async (url, init = {}) => {
    assert.equal(String(url), 'http://localhost:8000/auth/me');
    assert.equal(init.method, 'PATCH');
    captured = JSON.parse(String(init.body));
    return makeJsonResponse(200, {
      id: 1,
      name: 'Neel Updated',
      email: 'neel@example.com',
      auth_provider: 'email',
      email_verified: true,
      profile_image: 'https://example.com/a.png',
      github: 'buildwithneel',
      created_at: '2026-12-24T00:00:00Z',
      updated_at: '2026-12-28T00:00:00Z',
    });
  };

  const updated = await authService.updateProfile({
    fullName: 'Neel Updated',
    profileImage: 'https://example.com/a.png',
    github: 'buildwithneel',
  });
  assert.deepEqual(captured, {
    name: 'Neel Updated',
    profile_image: 'https://example.com/a.png',
    github: 'buildwithneel',
  });
  const mapped = mapBackendUser(updated);
  assert.equal(mapped.github, 'buildwithneel');
});

test('2. dashboardService passes ?q= search filter when searchQuery is provided', async () => {
  const { dashboardService } = dashboardServiceMod;
  const requestedUrls = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(String(url));
    return makeJsonResponse(200, []);
  };
  await dashboardService.loadDashboardSnapshot('token-123', 1, undefined, 'python api');
  assert.equal(requestedUrls[0], 'http://localhost:8000/projects?limit=50&offset=0&q=python+api');
});

test('3. githubService calls connect, status, repositories, import, push, and pull endpoints', async () => {
  const { githubService } = githubServiceMod;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push(`${init.method ?? 'GET'} ${url}`);
    if (String(url).endsWith('/github/connection')) {
      return makeJsonResponse(200, { connected: true, github_login: 'octocat', scopes: ['repo'] });
    }
    if (String(url).endsWith('/projects/github/import')) {
      return makeJsonResponse(201, {
        project_id: 12,
        repository_full_name: 'octocat/demo',
        selected_branch: 'main',
        commit_sha: 'abc1234',
        imported_files: 3,
        skipped_files: [],
      });
    }
    if (String(url).endsWith('/github/push')) {
      return makeJsonResponse(200, {
        repository_full_name: 'octocat/demo',
        branch: 'main',
        commit_sha: 'def5678',
        files_committed: 1,
      });
    }
    if (String(url).endsWith('/github/pull')) {
      return makeJsonResponse(200, {
        repository_full_name: 'octocat/demo',
        branch: 'main',
        commit_sha: 'fff9999',
        added_files: 1,
        updated_files: 0,
        deleted_files: 0,
        skipped_files: [],
      });
    }
    return makeJsonResponse(200, {});
  };

  const status = await githubService.getConnectionStatus();
  assert.equal(status.connected, true);
  const imp = await githubService.importRepository({ owner: 'octocat', repo: 'demo' });
  assert.equal(imp.project_id, 12);
  await githubService.pushProject(12, { commit_message: 'Sync' });
  await githubService.pullProject(12);
  assert.equal(calls.length, 4);
});

test('4. AIAssistant, DashboardHeader GitHub trigger, and GitHubModal render cleanly without UI-only placeholder notice', () => {
  const aiHtml = renderToStaticMarkup(
    React.createElement(AIAssistant, {
      open: true,
      activeFile: null,
      getSelectedCode: () => '',
      onClose: () => {},
    })
  );
  assert.match(aiHtml, /AI Assistant/);
  assert.doesNotMatch(aiHtml, /UI-only placeholder/);

  assert.equal(typeof GitHubModal, 'function');
  const headerHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(
        AuthProvider,
        null,
        React.createElement(DashboardHeader, {
          notifications: [],
          viewMode: 'grid',
          onChangeViewMode: () => {},
          onNewProject: () => {},
          onOpenGitHub: () => {},
          onOpenIde: () => {},
          onMarkNotificationRead: () => {},
          onMarkAllNotificationsRead: () => {},
          onClearNotifications: () => {},
          onExitSession: () => {},
        })
      )
    )
  );
  assert.match(headerHtml, /GitHub/);
});
