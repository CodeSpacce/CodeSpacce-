import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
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

let viteServer;
let panelResizeMod;
let workspaceUtilMod;

before(async () => {
  const localStorage = createStorageStub();
  const sessionStorage = createStorageStub();
  globalThis.window = {
    localStorage,
    sessionStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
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

  panelResizeMod = await viteServer.ssrLoadModule('/src/utils/panelResize.ts');
  workspaceUtilMod = await viteServer.ssrLoadModule('/src/utils/workspace.ts');
});

after(async () => {
  await viteServer?.close();
});

beforeEach(() => {
  globalThis.localStorage.clear();
});

test('1. clampPanelSize & computePointerResizeSize enforce exact bounds across explorer, compiler, and terminal', () => {
  const { PANEL_SIZE_BOUNDS, clampPanelSize, computePointerResizeSize } = panelResizeMod;

  assert.equal(clampPanelSize('explorer', 50), PANEL_SIZE_BOUNDS.explorer.min);
  assert.equal(clampPanelSize('explorer', 999), PANEL_SIZE_BOUNDS.explorer.max);
  assert.equal(clampPanelSize('explorer', Number.NaN), PANEL_SIZE_BOUNDS.explorer.defaultSize);

  assert.equal(clampPanelSize('compiler', 100), PANEL_SIZE_BOUNDS.compiler.min);
  assert.equal(clampPanelSize('compiler', 900), PANEL_SIZE_BOUNDS.compiler.max);
  assert.equal(clampPanelSize('terminal', 40), PANEL_SIZE_BOUNDS.terminal.min);
  assert.equal(clampPanelSize('terminal', 600), PANEL_SIZE_BOUNDS.terminal.max);

  // Explorer grows right (+clientX)
  assert.equal(computePointerResizeSize('explorer', 210, 200, 240), 250);
  // Compiler grows left (-clientX)
  assert.equal(computePointerResizeSize('compiler', 340, 1000, 940), 400);
  // Terminal grows upward (-clientY)
  assert.equal(computePointerResizeSize('terminal', 155, 700, 620), 235);
});

test('2. resolveSeparatorKeyResize supports Arrow/Shift+Arrow/Home/End/Enter per orientation', () => {
  const { PANEL_SIZE_BOUNDS, resolveSeparatorKeyResize } = panelResizeMod;

  // Horizontal splitter for left Explorer
  assert.equal(resolveSeparatorKeyResize('explorer', 210, 'ArrowRight', false), 226);
  assert.equal(resolveSeparatorKeyResize('explorer', 210, 'ArrowRight', true), 258);
  assert.equal(resolveSeparatorKeyResize('explorer', 210, 'ArrowLeft', false), 194);
  assert.equal(resolveSeparatorKeyResize('explorer', 210, 'Home'), PANEL_SIZE_BOUNDS.explorer.min);
  assert.equal(resolveSeparatorKeyResize('explorer', 210, 'End'), PANEL_SIZE_BOUNDS.explorer.max);
  assert.equal(resolveSeparatorKeyResize('explorer', 290, 'Enter'), PANEL_SIZE_BOUNDS.explorer.defaultSize);
  assert.equal(resolveSeparatorKeyResize('explorer', 210, 'ArrowUp'), null);

  // Right-docked Compiler splitter (ArrowLeft expands leftward, ArrowRight shrinks)
  assert.equal(resolveSeparatorKeyResize('compiler', 340, 'ArrowLeft', false), 356);
  assert.equal(resolveSeparatorKeyResize('compiler', 340, 'ArrowRight', true), 292);
  assert.equal(resolveSeparatorKeyResize('compiler', 340, 'Home'), PANEL_SIZE_BOUNDS.compiler.min);
  assert.equal(resolveSeparatorKeyResize('compiler', 340, 'End'), PANEL_SIZE_BOUNDS.compiler.max);
  assert.equal(resolveSeparatorKeyResize('compiler', 450, 'Enter'), PANEL_SIZE_BOUNDS.compiler.defaultSize);

  // Bottom Terminal splitter (ArrowUp expands upward, ArrowDown shrinks)
  assert.equal(resolveSeparatorKeyResize('terminal', 155, 'ArrowUp', false), 171);
  assert.equal(resolveSeparatorKeyResize('terminal', 155, 'ArrowDown', true), 107);
  assert.equal(resolveSeparatorKeyResize('terminal', 155, 'Home'), PANEL_SIZE_BOUNDS.terminal.min);
  assert.equal(resolveSeparatorKeyResize('terminal', 155, 'End'), PANEL_SIZE_BOUNDS.terminal.max);
  assert.equal(resolveSeparatorKeyResize('terminal', 260, 'Enter'), PANEL_SIZE_BOUNDS.terminal.defaultSize);
  assert.equal(resolveSeparatorKeyResize('terminal', 155, 'ArrowLeft'), null);
});

test('3. loadWorkspacePreferences persists valid sizes and clamps out-of-range stored panel sizes', () => {
  const {
    WORKSPACE_PREFS_STORAGE_KEY,
    DEFAULT_WORKSPACE_PREFERENCES,
    loadWorkspacePreferences,
    saveWorkspacePreferences,
  } = workspaceUtilMod;

  saveWorkspacePreferences({
    ...DEFAULT_WORKSPACE_PREFERENCES,
    explorerWidth: 265,
    compilerWidth: 420,
    terminalHeight: 220,
  });

  const loaded = loadWorkspacePreferences();
  assert.equal(loaded.explorerWidth, 265);
  assert.equal(loaded.compilerWidth, 420);
  assert.equal(loaded.terminalHeight, 220);

  globalThis.localStorage.setItem(
    WORKSPACE_PREFS_STORAGE_KEY,
    JSON.stringify({
      explorerWidth: 9999,
      compilerWidth: 10,
      terminalHeight: -50,
    })
  );
  const clamped = loadWorkspacePreferences();
  assert.equal(clamped.explorerWidth, 340);
  assert.equal(clamped.compilerWidth, 270);
  assert.equal(clamped.terminalHeight, 100);
});

test('4. Workspace separators expose keyboard focus, ARIA range attributes, and focus-visible styles', async () => {
  const workspaceSource = await fs.readFile(
    path.join(frontendRoot, 'src/pages/Workspace.tsx'),
    'utf8'
  );
  const cssSource = await fs.readFile(
    path.join(frontendRoot, 'src/styles/workspace.css'),
    'utf8'
  );

  // All 3 splitters must expose tabIndex, aria-valuemin/max/now, onKeyDown, and onDoubleClick
  assert.equal((workspaceSource.match(/role="separator"/g) ?? []).length, 3);
  assert.equal((workspaceSource.match(/tabIndex=\{0\}/g) ?? []).length >= 3, true);
  assert.equal((workspaceSource.match(/aria-valuenow=/g) ?? []).length, 3);
  assert.equal((workspaceSource.match(/aria-valuemin=/g) ?? []).length, 3);
  assert.equal((workspaceSource.match(/aria-valuemax=/g) ?? []).length, 3);
  assert.equal((workspaceSource.match(/handleResizeSeparatorKeyDown/g) ?? []).length >= 3, true);
  assert.equal((workspaceSource.match(/resetPanelSize/g) ?? []).length >= 3, true);

  assert.match(cssSource, /\.cs-resize-handle-x:focus-visible/);
  assert.match(cssSource, /\.cs-resize-handle-y:focus-visible/);
  assert.match(cssSource, /touch-action:\s*none/);
});
