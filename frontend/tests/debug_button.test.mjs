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
let debuggerUtilMod;
let debuggerServiceMod;
let cancellationMod;
let CompilerPanel;
let EditorToolbar;

const pythonFile = {
  id: 'file-py-1',
  name: 'main.py',
  languageId: 'python',
  content: 'x = 10\ny = 20\ntotal = x + y\nprint(total)\n',
  savedContent: 'x = 10\ny = 20\ntotal = x + y\nprint(total)\n',
  compilerVersion: 'Python 3.13.18',
  createdAt: 1,
  updatedAt: 1,
};

const cppFile = {
  id: 'file-cpp-1',
  name: 'main.cpp',
  languageId: 'cpp',
  content: '#include <iostream>\nint main(){ std::cout << 1; return 0; }\n',
  savedContent: '#include <iostream>\nint main(){ std::cout << 1; return 0; }\n',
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

  debuggerUtilMod = await viteServer.ssrLoadModule('/src/utils/debugger.ts');
  debuggerServiceMod = await viteServer.ssrLoadModule('/src/services/debuggerService.ts');
  cancellationMod = await viteServer.ssrLoadModule('/src/utils/executionCancellation.ts');
  CompilerPanel = (await viteServer.ssrLoadModule('/src/components/workspace/CompilerPanel.tsx')).default;
  EditorToolbar = (await viteServer.ssrLoadModule('/src/components/workspace/EditorToolbar.tsx')).default;
});

beforeEach(() => {
  process.env.VITE_COMPILER_API_BASE_URL = 'http://localhost:8001';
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
        activeFile: pythonFile,
        activeTab: 'debug',
        stdin: '',
        isRunning: false,
        isDebugging: false,
        result: null,
        breakpoints: [],
        debugResult: null,
        selectedDebugStep: 0,
        onSelectTab: () => {},
        onChangeCompilerVersion: () => {},
        onChangeStdin: () => {},
        onRun: () => {},
        onStop: () => {},
        onDebug: () => {},
        onToggleBreakpoint: () => {},
        onClearBreakpoints: () => {},
        onSelectDebugStep: () => {},
        onClearOutput: () => {},
        onClearDebugOutput: () => {},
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
        activeFile: pythonFile,
        fontSize: 14,
        isRunning: false,
        isDebugging: false,
        isEditorExpanded: false,
        isExplorerCollapsed: false,
        isCompilerCollapsed: false,
        isMinimapEnabled: true,
        isSplitView: false,
        onChangeCompilerVersion: () => {},
        onRun: () => {},
        onStop: () => {},
        onDebug: () => {},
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

test('1, 2 & 3. Debug button and breakpoint UI appear ONLY for Python and are restricted on unsupported languages', async () => {
  const { debuggerService } = debuggerServiceMod;

  assert.equal(debuggerService.isLanguageSupported('python'), true);
  assert.equal(debuggerService.isLanguageSupported('cpp'), false);
  assert.equal(debuggerService.isLanguageSupported('javascript'), false);

  // Python shows Debug buttons and interactive breakpoint controls
  const pyPanelHtml = renderCompilerPanel({ activeFile: pythonFile, breakpoints: [3] });
  assert.match(pyPanelHtml, /data-testid="compiler-debug-button"/);
  assert.match(pyPanelHtml, /data-testid="python-debug-panel"/);
  assert.match(pyPanelHtml, /data-testid="add-breakpoint-button"/);
  assert.match(pyPanelHtml, /Line 3/);

  const pyToolbarHtml = renderToolbar({ activeFile: pythonFile });
  assert.match(pyToolbarHtml, /data-testid="toolbar-debug-button"/);

  // Unsupported language (C++) and null activeFile hide Debug buttons and breakpoint controls
  const cppPanelHtml = renderCompilerPanel({ activeFile: cppFile, activeTab: 'output' });
  assert.match(cppPanelHtml, /<textarea[^>]*id="compiler-stdin"/);
  assert.match(cppPanelHtml, /placeholder="e.g. 7 5"/);
  assert.doesNotMatch(cppPanelHtml, /data-testid="compiler-debug-button"/);
  assert.doesNotMatch(cppPanelHtml, /data-testid="python-debug-panel"/);
  assert.doesNotMatch(cppPanelHtml, /data-testid="add-breakpoint-button"/);

  const cppToolbarHtml = renderToolbar({ activeFile: cppFile });
  assert.doesNotMatch(cppToolbarHtml, /data-testid="toolbar-debug-button"/);

  const nullToolbarHtml = renderToolbar({ activeFile: null });
  assert.doesNotMatch(nullToolbarHtml, /data-testid="toolbar-debug-button"/);

  // Service explicitly blocks non-Python requests without calling fetch
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return makeJsonResponse(200, {});
  };
  const unsupportedRes = await debuggerService.runDebugSession(cppFile, [1], '');
  assert.equal(fetchCalled, false);
  assert.equal(unsupportedRes.status, 'error');
  assert.equal(unsupportedRes.executionStatus, 'unsupported_language');
  assert.match(unsupportedRes.stderr, /Python files only/i);
});

test('4. Sends exact POST /debug request contract without disallowed extra fields', async () => {
  const { debuggerService } = debuggerServiceMod;

  let capturedUrl = null;
  let capturedInit = null;
  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    return makeJsonResponse(200, {
      status: 'accepted',
      stdout: '30\n',
      stderr: '',
      events: [
        {
          step: 1,
          event: 'breakpoint',
          line: 4,
          function: '<module>',
          locals: { x: '10', y: '20', total: '30' },
        },
      ],
      time: 0.045,
      memory: 12288,
    });
  };

  const res = await debuggerService.runDebugSession(pythonFile, [4, 2, 4], 'input1\n', {
    maxEvents: 75,
  });

  assert.equal(capturedUrl, 'http://localhost:8001/debug');
  assert.equal(capturedInit.method, 'POST');
  const payload = JSON.parse(String(capturedInit.body));
  assert.deepEqual(Object.keys(payload).sort(), [
    'breakpoints',
    'language',
    'max_events',
    'source_code',
    'stdin',
  ]);
  assert.equal(payload.language, 'python');
  assert.equal(payload.source_code, pythonFile.content);
  assert.deepEqual(payload.breakpoints, [2, 4]);
  assert.equal(payload.stdin, 'input1\n');
  assert.equal(payload.max_events, 75);

  assert.equal(res.status, 'success');
  assert.equal(res.executionStatus, 'accepted');
  assert.equal(res.durationMs, 45);
  assert.equal(res.stdout, '30\n');
  assert.equal(res.events.length, 1);
  assert.deepEqual(res.events[0].locals, { x: '10', y: '20', total: '30' });
});

test('5. Breakpoint validation enforces range, line count, deduplication, and 20-item limit', async () => {
  const {
    MAX_BREAKPOINTS,
    validateBreakpointLine,
    toggleBreakpointLine,
    normalizeBreakpointsForContent,
    validateDebugSessionInput,
  } = debuggerUtilMod;

  assert.equal(validateBreakpointLine(0, 10).valid, false);
  assert.equal(validateBreakpointLine(-3, 10).valid, false);
  assert.equal(validateBreakpointLine(1.5, 10).valid, false);
  assert.equal(validateBreakpointLine(11, 10).valid, false);
  assert.equal(validateBreakpointLine(50001).valid, false);
  assert.equal(validateBreakpointLine(4, 10).valid, true);

  // Toggle adds and removes cleanly in ascending order
  const added1 = toggleBreakpointLine([], 4, 10);
  assert.deepEqual(added1.breakpoints, [4]);
  const added2 = toggleBreakpointLine(added1.breakpoints, 2, 10);
  assert.deepEqual(added2.breakpoints, [2, 4]);
  const removed = toggleBreakpointLine(added2.breakpoints, 2, 10);
  assert.deepEqual(removed.breakpoints, [4]);

  // Enforce MAX_BREAKPOINTS = 20
  const twenty = Array.from({ length: MAX_BREAKPOINTS }, (_, idx) => idx + 1);
  const overflow = toggleBreakpointLine(twenty, 21, 30);
  assert.equal(overflow.breakpoints.length, 20);
  assert.match(overflow.error, /Maximum of 20/);

  // Content shrink strips invalid breakpoints
  const norm = normalizeBreakpointsForContent([1, 3, 99], 'a = 1\nb = 2\nc = 3\n');
  assert.deepEqual(norm.breakpoints, [1, 3]);
  assert.deepEqual(norm.removedLines, [99]);

  // Empty source rejected before HTTP
  const emptyCheck = validateDebugSessionInput(
    { ...pythonFile, content: '   \n  ' },
    [1],
    ''
  );
  assert.equal(emptyCheck.valid, false);

  const errHtml = renderCompilerPanel({
    activeFile: pythonFile,
    breakpointError: 'Breakpoint line 99 exceeds current file length.',
  });
  assert.match(errHtml, /data-testid="breakpoint-validation-error"/);
});

test('6 & 12. Prevents duplicate concurrent debug requests while preserving Run and Stop functionality', () => {
  const debugCoordinator = cancellationMod.createExecutionCoordinator();
  const first = debugCoordinator.begin(pythonFile.id);
  assert.ok(first);
  assert.equal(debugCoordinator.begin(pythonFile.id), null);

  // Debugging disables both Debug and Run in UI, leaving Stop exclusively tied to active Run
  const debuggingHtml = renderCompilerPanel({
    activeFile: pythonFile,
    isDebugging: true,
    isRunning: false,
  });
  assert.match(debuggingHtml, />Debugging</);
  assert.doesNotMatch(debuggingHtml, /data-testid="compiler-stop-button"/);

  // Finishing allows immediate re-debug cleanly
  assert.equal(debugCoordinator.finish(first.executionId), true);
  const reDebug = debugCoordinator.begin(pythonFile.id);
  assert.ok(reDebug);
  assert.equal(debugCoordinator.finish(reDebug.executionId), true);

  // Active Run still renders Stop button untouched while Debug stays disabled cleanly
  const runningHtml = renderCompilerPanel({
    activeFile: pythonFile,
    isRunning: true,
    isDebugging: false,
  });
  assert.match(runningHtml, /data-testid="compiler-stop-button"/);
  assert.match(runningHtml, />Stop</);
});

test('7 & 8. Renders trace events, inspected locals table, and honest empty variable state without fabrication', () => {
  const debugResult = {
    executionSource: 'compiler-debug-api',
    status: 'success',
    executionStatus: 'accepted',
    stdout: '30\n',
    stderr: '',
    durationMs: 28,
    compilerVersion: 'Python 3.13.18',
    events: [
      { step: 1, event: 'line', line: 1, function: '<module>', locals: {} },
      {
        step: 2,
        event: 'breakpoint',
        line: 3,
        function: '<module>',
        locals: { x: '10', y: '20', total: '30' },
      },
    ],
  };

  // Step 0 has genuinely empty locals
  const step0Html = renderCompilerPanel({
    activeFile: pythonFile,
    activeTab: 'debug',
    debugResult,
    selectedDebugStep: 0,
  });
  assert.match(step0Html, /data-testid="debug-status-label"[^>]*>Completed</);
  assert.match(step0Html, /Step 1\/2/);
  assert.match(step0Html, /No local variables in scope/);
  assert.doesNotMatch(step0Html, /data-testid="debug-variables-table"/);

  // Step 1 renders actual locals and stdout
  const step1Html = renderCompilerPanel({
    activeFile: pythonFile,
    activeTab: 'debug',
    debugResult,
    selectedDebugStep: 1,
  });
  assert.match(step1Html, /Step 2\/2/);
  assert.match(step1Html, /data-testid="debug-variables-table"/);
  assert.match(step1Html, />total</);
  assert.match(step1Html, />30</);
  assert.match(step1Html, /Debug Stdout/);
});

test('9, 10 & 11. Handles runtime errors, timeout, missing 404 endpoint, 401/403, 400/422, 500, network, and malformed payloads', async () => {
  const { debuggerService } = debuggerServiceMod;

  // Runtime error trace
  globalThis.fetch = async () =>
    makeJsonResponse(200, {
      status: 'runtime_error',
      stdout: '',
      stderr: 'ZeroDivisionError: division by zero',
      events: [{ step: 1, event: 'exception', line: 2, function: '<module>', locals: { a: '0' } }],
      time: 0.02,
      memory: null,
    });
  const runtimeErr = await debuggerService.runDebugSession(pythonFile, [2], '');
  assert.equal(runtimeErr.status, 'error');
  assert.equal(runtimeErr.executionStatus, 'runtime_error');
  assert.match(runtimeErr.stderr, /ZeroDivisionError/);
  assert.equal(runtimeErr.events[0].event, 'exception');

  // Time limit exceeded
  globalThis.fetch = async () =>
    makeJsonResponse(200, {
      status: 'time_limit_exceeded',
      stdout: '',
      stderr: 'Execution time limit exceeded',
      events: [],
      time: 5.0,
      memory: null,
    });
  const tle = await debuggerService.runDebugSession(pythonFile, [], '');
  assert.equal(tle.executionStatus, 'time_limit_exceeded');
  const tleHtml = renderCompilerPanel({ debugResult: tle });
  assert.match(tleHtml, />Timed Out</);

  // Missing 404 endpoint renders honest unavailable banner
  globalThis.fetch = async () => makeJsonResponse(404, { detail: 'Not Found' });
  const missingEndpoint = await debuggerService.runDebugSession(pythonFile, [2], '');
  assert.equal(missingEndpoint.executionStatus, 'endpoint_unavailable');
  const unavailableHtml = renderCompilerPanel({ debugResult: missingEndpoint });
  assert.match(unavailableHtml, /data-testid="debug-unavailable-banner"/);
  assert.match(unavailableHtml, /404 Not Found/);

  // 401 Unauthorized
  globalThis.fetch = async () =>
    makeJsonResponse(401, { detail: 'Invalid or missing compiler internal authentication token' });
  const unauth = await debuggerService.runDebugSession(pythonFile, [], '');
  assert.equal(unauth.executionStatus, 'unauthorized');

  // 400 / 422 validation
  globalThis.fetch = async () =>
    makeJsonResponse(422, { detail: 'Breakpoint line numbers must be between 1 and 50000' });
  const valErr = await debuggerService.runDebugSession(pythonFile, [1], '');
  assert.equal(valErr.executionStatus, 'validation_error');

  // 500 server error
  globalThis.fetch = async () => makeJsonResponse(500, { detail: 'Internal server error' });
  const serverErr = await debuggerService.runDebugSession(pythonFile, [], '');
  assert.equal(serverErr.executionStatus, 'internal_error');

  // Malformed response (events not array / missing status)
  globalThis.fetch = async () => makeJsonResponse(200, { status: 'accepted', events: 'invalid' });
  const malformed = await debuggerService.runDebugSession(pythonFile, [], '');
  assert.equal(malformed.executionStatus, 'invalid_response');

  // Network error
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const netErr = await debuggerService.runDebugSession(pythonFile, [], '');
  assert.equal(netErr.executionStatus, 'service_unavailable');
});

test('13 & 14. Monaco breakpoint decorations clean up cleanly on language change, file deletion, and unmount', () => {
  const {
    buildMonacoDebugDecorations,
    clearFileDebugResult,
    pruneDebugMapByFileIds,
  } = debuggerUtilMod;

  // Decorations emit for enabled Python file with line bounds
  const pySpecs = buildMonacoDebugDecorations(true, [1, 3, 99], 3, 5);
  assert.equal(pySpecs.length, 3);
  assert.deepEqual(
    pySpecs.map((s) => `${s.kind}:${s.lineNumber}`),
    ['breakpoint:1', 'breakpoint:3', 'active-line:3']
  );

  // Disabled (switched to C++ / Read-only off) clears all markers cleanly
  assert.deepEqual(buildMonacoDebugDecorations(false, [1, 3], 3, 5), []);

  // File pruning removes deleted files' state cleanly without touching surviving files
  const pruned = pruneDebugMapByFileIds(
    { 'file-py-1': [2, 4], 'deleted-file': [1] },
    new Set(['file-py-1'])
  );
  assert.deepEqual(pruned, { 'file-py-1': [2, 4] });

  const cleared = clearFileDebugResult(
    {
      'file-py-1': { status: 'success' },
      'file-py-2': { status: 'success' },
    },
    'file-py-1'
  );
  assert.equal('file-py-1' in cleared, false);
  assert.equal('file-py-2' in cleared, true);

  // Unmount / project switch aborts active debug request cleanly
  const debugCoordinator = cancellationMod.createExecutionCoordinator();
  const started = debugCoordinator.begin(pythonFile.id);
  assert.ok(started);
  assert.equal(started.signal.aborted, false);
  debugCoordinator.dispose();
  assert.equal(started.signal.aborted, true);
  assert.equal(debugCoordinator.isCurrent(started.executionId), false);
});
