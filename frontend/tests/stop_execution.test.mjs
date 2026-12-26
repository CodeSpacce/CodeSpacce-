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
let cancellationMod;
let compilerServiceMod;
let apiClientMod;
let CompilerPanel;
let EditorToolbar;

const cppFile = {
  id: 'file-cpp-stop',
  name: 'main.cpp',
  languageId: 'cpp',
  content: '#include <iostream>\nint main(){ std::cout << "ok"; return 0; }',
  savedContent: '#include <iostream>\nint main(){ std::cout << "ok"; return 0; }',
  compilerVersion: 'G++ 14.4.0 (C++)',
  createdAt: 1,
  updatedAt: 1,
};

before(async () => {
  process.env.VITE_COMPILER_API_BASE_URL = 'http://localhost:8001';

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

  cancellationMod = await viteServer.ssrLoadModule('/src/utils/executionCancellation.ts');
  compilerServiceMod = await viteServer.ssrLoadModule('/src/services/compilerService.ts');
  apiClientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  CompilerPanel = (await viteServer.ssrLoadModule('/src/components/workspace/CompilerPanel.tsx')).default;
  EditorToolbar = (await viteServer.ssrLoadModule('/src/components/workspace/EditorToolbar.tsx')).default;
});

beforeEach(() => {
  globalThis.window.localStorage.clear();
  globalThis.window.sessionStorage.clear();
});

after(async () => {
  await viteServer?.close();
});

function renderCompilerPanel(props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(CompilerPanel, {
        activeFile: cppFile,
        activeTab: 'output',
        stdin: '',
        isRunning: false,
        result: null,
        onSelectTab: () => {},
        onChangeCompilerVersion: () => {},
        onChangeStdin: () => {},
        onRun: () => {},
        onStop: () => {},
        onClearOutput: () => {},
        ...props,
      })
    )
  );
}

function renderToolbar(props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(EditorToolbar, {
        activeFile: cppFile,
        fontSize: 14,
        isRunning: false,
        isEditorExpanded: false,
        isExplorerCollapsed: false,
        isCompilerCollapsed: false,
        isMinimapEnabled: true,
        isSplitView: false,
        onChangeCompilerVersion: () => {},
        onRun: () => {},
        onStop: () => {},
        onUndo: () => {},
        onRedo: () => {},
        onFind: () => {},
        onFormat: () => {},
        onZoomIn: () => {},
        onZoomOut: () => {},
        onResetZoom: () => {},
        onToggleMinimap: () => {},
        onToggleSplitView: () => {},
        onOpenEditorSettings: () => {},
        onToggleExpandEditor: () => {},
        onToggleExplorer: () => {},
        onToggleCompiler: () => {},
        ...props,
      })
    )
  );
}

test('1 & 2. Stop button is visible ONLY while execution is active and hidden when idle', () => {
  const idlePanelHtml = renderCompilerPanel({ isRunning: false });
  assert.doesNotMatch(idlePanelHtml, /data-testid="compiler-stop-button"/);
  assert.match(idlePanelHtml, />Run</);

  const runningPanelHtml = renderCompilerPanel({ isRunning: true });
  assert.match(runningPanelHtml, /data-testid="compiler-stop-button"/);
  assert.match(runningPanelHtml, />Stop</);
  assert.match(runningPanelHtml, />Running</);

  const stoppingPanelHtml = renderCompilerPanel({ isRunning: true, isStopping: true });
  assert.match(stoppingPanelHtml, />Stopping</);
  assert.match(stoppingPanelHtml, /disabled=""/);

  const idleToolbarHtml = renderToolbar({ isRunning: false });
  assert.doesNotMatch(idleToolbarHtml, /data-testid="toolbar-stop-button"/);

  const runningToolbarHtml = renderToolbar({ isRunning: true });
  assert.match(runningToolbarHtml, /data-testid="toolbar-stop-button"/);
  assert.match(runningToolbarHtml, /aria-label="Stop execution"/);
});

test('3. Duplicate Stop calls are ignored and abort signal fires once', () => {
  const coordinator = cancellationMod.createExecutionCoordinator();
  const started = coordinator.begin(cppFile.id);
  assert.ok(started);
  assert.equal(coordinator.begin(cppFile.id), null);

  let abortCount = 0;
  started.signal.addEventListener('abort', () => {
    abortCount += 1;
  });

  const firstStop = coordinator.cancel();
  const secondStop = coordinator.cancel();

  assert.equal(firstStop.cancelled, true);
  assert.equal(firstStop.targetFileId, cppFile.id);
  assert.equal(secondStop.cancelled, false);
  assert.equal(secondStop.targetFileId, null);
  assert.equal(abortCount, 1);
  assert.equal(coordinator.getSnapshot().isRunning, false);
});

test('4 & 5. Aborting an in-flight compiler request sets cancelled state honestly without faking server termination', async () => {
  const { compilerService, CLIENT_CANCELLED_NOTICE } = compilerServiceMod;
  const coordinator = cancellationMod.createExecutionCoordinator();
  const started = coordinator.begin(cppFile.id);
  assert.ok(started);

  let seenAbortInFetch = false;
  globalThis.fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      assert.ok(init?.signal instanceof AbortSignal);
      if (init.signal.aborted) {
        seenAbortInFetch = true;
        reject(new DOMException('The operation was aborted.', 'AbortError'));
        return;
      }
      init.signal.addEventListener('abort', () => {
        seenAbortInFetch = true;
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      });
    });

  const executionPromise = compilerService.execute(cppFile, '', { signal: started.signal });
  coordinator.cancel();
  const result = await executionPromise;

  assert.equal(seenAbortInFetch, true);
  assert.equal(result.status, 'error');
  assert.equal(result.executionStatus, 'cancelled');
  assert.equal(result.executionSource, 'error');
  assert.equal(result.memoryKb, null);
  assert.match(result.stderr, /client-side only/i);
  assert.match(result.stderr, /does not expose a server-side process or container termination endpoint/i);

  // Verify pre-aborted signal short-circuits without calling fetch
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return makeJsonResponse(200, { status: 'accepted' });
  };
  const abortedController = new AbortController();
  abortedController.abort();
  const preAborted = await compilerService.execute(cppFile, '', { signal: abortedController.signal });
  assert.equal(fetchCalled, false);
  assert.equal(preAborted.executionStatus, 'cancelled');

  // Verify UI renders honest client cancellation status & banner without claiming server kill
  const cancelledPanelHtml = renderCompilerPanel({
    activeTab: 'output',
    isRunning: false,
    result: preAborted,
  });
  assert.match(cancelledPanelHtml, /Cancelled \(Client\)/);
  assert.match(cancelledPanelHtml, /data-testid="execution-cancelled-banner"/);
  assert.ok(cancelledPanelHtml.includes('does not expose a server-side process'));
  assert.doesNotMatch(cancelledPanelHtml, /container terminated successfully/i);
  assert.ok(CLIENT_CANCELLED_NOTICE.includes('client-side only'));
});

test('6. Internal HTTP timeout stays distinct from user cancellation and server errors remain errors', async () => {
  const { compilerRequest } = apiClientMod;
  const { compilerService } = compilerServiceMod;

  globalThis.fetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        reject(new DOMException('Timed out', 'AbortError'));
      });
    });

  await assert.rejects(
    () =>
      compilerRequest('/execute', {
        method: 'POST',
        timeoutMs: 15,
        body: '{}',
      }),
    (error) => {
      assert.equal(error.code, 'TIMEOUT');
      return true;
    }
  );

  // Normal server 500 does not get mislabeled as cancelled
  globalThis.fetch = async () => makeJsonResponse(500, { detail: 'Compiler backend failed' });
  const serverFailure = await compilerService.execute(cppFile, '');
  assert.equal(serverFailure.executionStatus, 'internal_error');
  assert.match(serverFailure.stderr, /Compiler backend failed/);
});

test('7. Stale execution responses cannot overwrite newer runs and dispose aborts active requests on unmount', async () => {
  const { compilerService } = compilerServiceMod;
  const coordinator = cancellationMod.createExecutionCoordinator();

  let rejectFirst;
  let resolveSecond;
  let callIndex = 0;
  globalThis.fetch = (_url, _init) =>
    new Promise((resolve, reject) => {
      callIndex += 1;
      if (callIndex === 1) {
        rejectFirst = reject;
      } else {
        resolveSecond = resolve;
      }
    });

  const run1 = coordinator.begin(cppFile.id);
  assert.ok(run1);
  const promise1 = compilerService.execute(cppFile, '', { signal: run1.signal });

  coordinator.cancel();
  assert.equal(coordinator.isCurrent(run1.executionId), false);

  const run2 = coordinator.begin(cppFile.id);
  assert.ok(run2);
  const promise2 = compilerService.execute(cppFile, '', { signal: run2.signal });

  // Stale rejection from run #1 must NOT report current or finish run #2
  rejectFirst(new Error('late stale failure'));
  await promise1;
  assert.equal(coordinator.isCurrent(run1.executionId), false);
  assert.equal(coordinator.finish(run1.executionId), false);
  assert.equal(coordinator.isCurrent(run2.executionId), true);
  assert.equal(coordinator.getSnapshot().isRunning, true);

  resolveSecond(
    makeJsonResponse(200, {
      status: 'accepted',
      stdout: 'run-2-output\n',
      stderr: '',
      compile_output: '',
      time: 0.01,
      memory: 2048,
    })
  );
  const result2 = await promise2;
  assert.equal(result2.stdout, 'run-2-output\n');
  assert.equal(coordinator.finish(run2.executionId), true);

  // Dispose (unmount / project switch) aborts pending run cleanly
  const run3 = coordinator.begin(cppFile.id);
  assert.ok(run3);
  assert.equal(run3.signal.aborted, false);
  coordinator.dispose();
  assert.equal(run3.signal.aborted, true);
  assert.equal(coordinator.isCurrent(run3.executionId), false);
});

test('8, 9 & 10. New run succeeds immediately after Stop; compiler languages and Browser JS/HTML keep working', async () => {
  const { compilerService } = compilerServiceMod;
  const coordinator = cancellationMod.createExecutionCoordinator();

  const first = coordinator.begin(cppFile.id);
  assert.ok(first);
  coordinator.cancel();

  const second = coordinator.begin(cppFile.id);
  assert.ok(second);
  globalThis.fetch = async (_url, init) => {
    const parsed = JSON.parse(String(init.body));
    assert.equal(init.signal instanceof AbortSignal, true);
    assert.equal(init.signal.aborted, false);
    return makeJsonResponse(200, {
      status: 'accepted',
      stdout: `ran-${parsed.language}\n`,
      stderr: '',
      compile_output: '',
      time: 0.012,
      memory: 1024,
    });
  };

  for (const [languageId, compilerVersion, name] of [
    ['c', 'GCC 14.3.0 (C)', 'main.c'],
    ['cpp', 'G++ 14.4.0 (C++)', 'main.cpp'],
    ['python', 'Python 3.13.18', 'main.py'],
    ['java', 'OpenJDK 25', 'Main.java'],
    ['php', 'PHP 8.4 (Compiler API)', 'main.php'],
    ['ruby', 'Ruby 3.4 (Compiler API)', 'main.rb'],
    ['go', 'Go 1.24 (Compiler API)', 'main.go'],
    ['javascript', 'Node.js v24.24.0 (Compiler API)', 'main.js'],
  ]) {
    const res = await compilerService.execute(
      { ...cppFile, id: `lang-${languageId}`, name, languageId, compilerVersion },
      '',
      { signal: second.signal }
    );
    assert.equal(res.status, 'success');
    assert.equal(res.executionStatus, 'accepted');
    assert.equal(res.stdout, `ran-${languageId}\n`);
  }
  assert.equal(coordinator.finish(second.executionId), true);

  // Local Browser JS & HTML execution still work offline without hitting fetch
  let browserFetchCalls = 0;
  globalThis.fetch = async () => {
    browserFetchCalls += 1;
    return makeJsonResponse(500, {});
  };

  const jsResult = await compilerService.execute(
    {
      ...cppFile,
      id: 'js-browser',
      name: 'script.js',
      languageId: 'javascript',
      content: 'console.log("browser-ok");',
      compilerVersion: 'Browser JS (ES2024)',
    },
    ''
  );
  assert.equal(browserFetchCalls, 0);
  assert.equal(jsResult.executionSource, 'browser-runtime');
  assert.match(jsResult.stdout, /browser-ok/);

  const htmlResult = await compilerService.execute(
    {
      ...cppFile,
      id: 'html-preview',
      name: 'index.html',
      languageId: 'html',
      content: '<h1>Hello</h1>',
      compilerVersion: 'HTML5 Browser Preview',
    },
    ''
  );
  assert.equal(browserFetchCalls, 0);
  assert.equal(htmlResult.executionSource, 'browser-runtime');
  assert.match(htmlResult.previewHtml, /<h1>Hello<\/h1>/);
});
