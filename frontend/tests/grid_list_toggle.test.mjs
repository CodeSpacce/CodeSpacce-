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

let viteServer;
let dashboardServiceMod;
let ProjectViewsMod;
let SharedWithMeSection;
let DashboardHeader;
let sharingServiceMod;
let Dashboard;
let AuthProvider;
let ToastProvider;

before(async () => {
  process.env.VITE_API_BASE_URL = '';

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
    location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/dashboard', search: '' },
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

  dashboardServiceMod = await viteServer.ssrLoadModule('/src/services/dashboardService.ts');
  ProjectViewsMod = await viteServer.ssrLoadModule('/src/components/dashboard/ProjectViews.tsx');
  SharedWithMeSection = (
    await viteServer.ssrLoadModule('/src/components/dashboard/SharedWithMeSection.tsx')
  ).default;
  DashboardHeader = (
    await viteServer.ssrLoadModule('/src/components/dashboard/DashboardHeader.tsx')
  ).default;
  sharingServiceMod = await viteServer.ssrLoadModule('/src/services/sharingService.ts');
  Dashboard = (await viteServer.ssrLoadModule('/src/pages/Dashboard.tsx')).default;
  AuthProvider = (await viteServer.ssrLoadModule('/src/contexts/AuthContext.tsx')).AuthProvider;
  ToastProvider = (await viteServer.ssrLoadModule('/src/components/ui/Toast.tsx')).ToastProvider;
});

after(async () => {
  await viteServer?.close();
});

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();
  globalThis.window.location.search = '';
});

function renderDashboard(initialEntry = '/dashboard') {
  return renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      { initialEntries: [initialEntry] },
      React.createElement(
        ToastProvider,
        null,
        React.createElement(AuthProvider, null, React.createElement(Dashboard))
      )
    )
  );
}

test('1. dashboardService normalizes, saves, loads, and falls back view mode safely', () => {
  const {
    dashboardService,
    normalizeProjectViewMode,
    VIEW_MODE_STORAGE_KEY,
  } = dashboardServiceMod;

  assert.equal(normalizeProjectViewMode('grid'), 'grid');
  assert.equal(normalizeProjectViewMode('  LIST  '), 'list');
  assert.equal(normalizeProjectViewMode('cards'), null);
  assert.equal(normalizeProjectViewMode(null), null);

  assert.equal(dashboardService.loadViewMode(), 'grid');

  dashboardService.saveViewMode('list');
  assert.equal(globalThis.localStorage.getItem(VIEW_MODE_STORAGE_KEY), 'list');
  assert.equal(dashboardService.loadViewMode(), 'list');

  globalThis.localStorage.setItem(VIEW_MODE_STORAGE_KEY, 'corrupt-value');
  assert.equal(dashboardService.loadViewMode(), 'grid');

  // Survives throwing storage gracefully
  const originalLocalStorage = globalThis.window.localStorage;
  globalThis.window.localStorage = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('quota exceeded');
    },
  };
  assert.doesNotThrow(() => dashboardService.saveViewMode('list'));
  assert.equal(dashboardService.loadViewMode(), 'grid');
  globalThis.window.localStorage = originalLocalStorage;
});

test('2. resolveInitialViewMode respects URL query params and falls back to saved view mode', () => {
  const { dashboardService } = dashboardServiceMod;

  dashboardService.saveViewMode('list');
  assert.equal(dashboardService.resolveInitialViewMode(''), 'list');
  assert.equal(dashboardService.resolveInitialViewMode('?view=grid'), 'grid');
  assert.equal(dashboardService.resolveInitialViewMode('?tab=recent&view=LIST'), 'list');
  assert.equal(dashboardService.resolveInitialViewMode('?view=kanban'), 'list');

  globalThis.localStorage.clear();
  assert.equal(dashboardService.resolveInitialViewMode('?view=invalid'), 'grid');
});

test('3. Dashboard & DashboardHeader mount cleanly across URL view params and saved view preference', () => {
  const { dashboardService } = dashboardServiceMod;

  // Explicit URL param resolves to list while Dashboard renders without errors
  assert.equal(dashboardService.resolveInitialViewMode('?view=list'), 'list');
  const urlListHtml = renderDashboard('/dashboard?view=list');
  assert.match(urlListHtml, /Developer Dashboard/);
  assert.match(urlListHtml, /Loading dashboard projects/);

  // Returning to /dashboard without ?view= preserves saved localStorage preference
  dashboardService.saveViewMode('list');
  assert.equal(dashboardService.resolveInitialViewMode(''), 'list');
  const returnedListHtml = renderDashboard('/dashboard');
  assert.match(returnedListHtml, /Developer Dashboard/);

  // Invalid query param falls back safely to stored preference
  assert.equal(dashboardService.resolveInitialViewMode('?view=unknown'), 'list');
  const fallbackHtml = renderDashboard('/dashboard?view=unknown');
  assert.match(fallbackHtml, /Developer Dashboard/);

  // DashboardHeader renders cleanly for both view modes
  for (const mode of ['grid', 'list']) {
    const headerHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          AuthProvider,
          null,
          React.createElement(DashboardHeader, {
            isRemoteBackend: false,
            notifications: [],
            viewMode: mode,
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
    assert.match(headerHtml, /Developer Dashboard|IDE Workspace/);
  }
});

test('4. ProjectCard (Grid) and ProjectListRow (List) preserve identical project data and actions', () => {
  const { ProjectCard, ProjectListRow } = ProjectViewsMod;

  const sampleProject = {
    id: 'proj-alpha',
    name: 'Graph Algorithms',
    description: 'Shortest path and spanning tree experiments',
    languageId: 'cpp',
    fileCount: 4,
    createdAt: Date.now() - 86_400_000,
    updatedAt: Date.now() - 120_000,
    lastOpenedAt: Date.now() - 60_000,
    isDemo: false,
    isCloud: true,
    entryFileName: 'main.cpp',
  };

  const gridMarkup = renderToStaticMarkup(
    React.createElement(ProjectCard, {
      project: sampleProject,
      onOpen: () => {},
      onRequestDelete: () => {},
      onExportZip: () => {},
      isExporting: false,
    })
  );

  const listMarkup = renderToStaticMarkup(
    React.createElement(ProjectListRow, {
      project: sampleProject,
      onOpen: () => {},
      onRequestDelete: () => {},
      onExportZip: () => {},
      isExporting: false,
    })
  );

  assert.match(gridMarkup, /4 files/);
  assert.match(listMarkup, />4</);

  for (const markup of [gridMarkup, listMarkup]) {
    assert.match(markup, /Graph Algorithms/);
    assert.match(markup, /Shortest path and spanning tree experiments/);
    assert.match(markup, /C\+\+/);
    assert.match(markup, /aria-label="Download Graph Algorithms as ZIP"/);
    assert.match(markup, /aria-label="Delete Graph Algorithms"/);
    assert.match(markup, /Open/);
  }

  // Responsive layout classes present in list row
  assert.match(listMarkup, /flex-col/);
  assert.match(listMarkup, /sm:flex-row/);
});

test('5. SharedWithMeSection switches cleanly between Grid and List layouts with full parity', () => {
  const mappedItem = sharingServiceMod.mapBackendSharedProject({
    id: 88,
    name: 'Shared Backend API',
    description: 'REST service template',
    language: 'python',
    file_count: 2,
    owner_id: 7,
    owner_name: 'Alice',
    owner_email: 'alice@example.com',
    role: 'editor',
    created_at: new Date(Date.now() - 10_000).toISOString(),
    updated_at: new Date(Date.now() - 5_000).toISOString(),
  });
  assert.ok(mappedItem);

  const state = {
    status: 'ready',
    items: [mappedItem],
    errorMessage: null,
    canRetry: false,
  };

  const sharedGrid = renderToStaticMarkup(
    React.createElement(SharedWithMeSection, {
      id: 'shared-with-me',
      state,
      viewMode: 'grid',
      onOpenProject: () => {},
      onRetry: () => {},
    })
  );

  const sharedList = renderToStaticMarkup(
    React.createElement(SharedWithMeSection, {
      id: 'shared-with-me',
      state,
      viewMode: 'list',
      onOpenProject: () => {},
      onRetry: () => {},
    })
  );

  assert.match(sharedGrid, /grid-cols-1 gap-4 sm:grid-cols-2/);
  assert.match(sharedList, /space-y-2\.5/);
  assert.match(sharedList, /sm:flex-row/);

  assert.match(sharedGrid, /2 files/);
  assert.match(sharedList, />2</);

  for (const markup of [sharedGrid, sharedList]) {
    assert.match(markup, /Shared Backend API/);
    assert.match(markup, /REST service template/);
    assert.match(markup, /Alice/);
    assert.match(markup, /EDITOR/);
  }
});

test('6. Dashboard source keeps search state shared across views and provides accessible toggle styling', async () => {
  const dashboardSource = await fs.readFile(
    path.join(frontendRoot, 'src/pages/Dashboard.tsx'),
    'utf8'
  );

  // Both views consume the same filteredProjects state (search/filter data preserved on toggle)
  assert.match(dashboardSource, /viewMode === 'grid'[\s\S]*filteredProjects\.map/);
  assert.match(dashboardSource, /filteredProjects\.map[\s\S]*ProjectListRow/);

  // Keyboard focus visibility, responsive container, and cross-tab sync exist
  assert.match(dashboardSource, /focus-visible:ring-2/);
  assert.match(dashboardSource, /shrink-0/);
  assert.match(dashboardSource, /addEventListener\('storage'/);
  assert.match(dashboardSource, /setSearchParams/);
});
