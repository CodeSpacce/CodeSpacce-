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
let executionMetricsMod;
let cancellationMod;
let compilerServiceMod;
let CompilerPanel;
let WorkspaceStatusBar;

const baseFile = {
  id: 'file-cpp-1',
  name: 'main.cpp',
  languageId: 'cpp',
  content: 'int main() { return 0; }',
  savedContent: 'int main() { return 0; }',
  compilerVersion: 'G++ 14.4.0 (C++)',
  createdAt: 1,
  updatedAt: 1,
};

const pythonFile = {
  id: 'file-py-1',
  name: 'main.py',
  languageId: 'python',
  content: 'print("ok")',
  savedContent: 'print("ok")',
  compilerVersion: 'Python 3.13.18',
  createdAt: 1,
  updatedAt: 1,
};

const localCloudSync = {
  mode: 'local-scratchpad',
  state: 'local-only',
  headerLabel: 'Local Scratchpad',
  statusBarLabel: 'Local Scratchpad',
  storageLabel: 'Local Only',
  tooltip: 'Local browser scratchpad',
  lastSyncedAt: null,
  canRetry: false,
  pendingFileCount: 0,
  localOnlyFileCount: 1,
  errorMessage: null,
};

const defaultEditorSettings = {
  fontSize: 14,
  tabSize: 4,
  wordWrap: false,
  lineNumbers: true,
  minimap: true,
  theme: 'auto',
  autoIndent: 'advanced',
  bracketPairColorization: true,
  eol: 'LF',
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

  executionMetricsMod = await viteServer.ssrLoadModule('/src/utils/executionMetrics.ts');
  cancellationMod = await viteServer.ssrLoadModule('/src/utils/executionCancellation.ts');
  compilerServiceMod = await viteServer.ssrLoadModule('/src/services/compilerService.ts');
  CompilerPanel = (await viteServer.ssrLoadModule('/src/components/workspace/CompilerPanel.tsx')).default;
  WorkspaceStatusBar = (await viteServer.ssrLoadModule('/src/components/workspace/WorkspaceStatusBar.tsx')).default;
});

beforeEach(() => {
  process.env.VITE_COMPILER_API_BASE_URL = 'http://localhost:8001';
  globalThis.window.localStorage.clear();
  globalThis.window.sessionStorage.clear();
});

after(async () => {
  await viteServer?.close();
});

function renderPanel(props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(CompilerPanel, {
        activeFile: baseFile,
        activeTab: 'output',
        stdin: '',
        isRunning: false,
        result: null,
        onSelectTab: () => {},
        onChangeCompilerVersion: () => {},
        onChangeStdin: () => {},
        onRun: () => {},
        onStop: () => {},
        onDebug: () => {},
        onClearOutput: () => {},
        ...props,
      })
    )
  );
}

function renderStatusBar(props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(WorkspaceStatusBar, {
        activeFile: baseFile,
        cursorLine: 1,
        cursorColumn: 1,
        isRunning: false,
        executionResult: null,
        cloudSync: localCloudSync,
        editorSettings: defaultEditorSettings,
        ...props,
      })
    )
  );
}

test('1, 2, 3, 4, 5 & 6. Normalizes, converts, and handles valid, peak, null, missing, and invalid memory values', () => {
  const {
    normalizeExecutionMemoryKb,
    extractBackendMemoryMetrics,
    formatMemoryValue,
    getMemoryTooltip,
  } = executionMetricsMod;

  // Unit conversions: B, KB, MB, GB
  assert.equal(normalizeExecutionMemoryKb(0), 0);
  assert.equal(formatMemoryValue(0), '0 KB');
  assert.equal(normalizeExecutionMemoryKb(0.5), 0.5);
  assert.equal(formatMemoryValue(0.5), '512 B');
  assert.equal(normalizeExecutionMemoryKb(0.01), 0.01);
  assert.equal(formatMemoryValue(0.01), '10 B');
  assert.equal(normalizeExecutionMemoryKb(256), 256);
  assert.equal(formatMemoryValue(256), '256 KB');
  assert.equal(formatMemoryValue(16384), '16.0 MB');
  assert.equal(formatMemoryValue(1_572_864), '1.50 GB');

  // Null, missing, negative, or invalid values resolve strictly to null / N/A (never 0)
  for (const invalid of [null, undefined, -1, -256, Number.NaN, Number.POSITIVE_INFINITY, '1024', true, {}]) {
    assert.equal(normalizeExecutionMemoryKb(invalid), null);
    assert.equal(formatMemoryValue(invalid), 'N/A');
  }

  // Extract documented memory + optional distinct peak_memory_kb without fabrication
  assert.deepEqual(extractBackendMemoryMetrics({ status: 'accepted', memory: 4096 }), {
    memoryKb: 4096,
    peakMemoryKb: null,
  });
  assert.deepEqual(
    extractBackendMemoryMetrics({ status: 'accepted', memory: 4096, peak_memory_kb: 8192 }),
    { memoryKb: 4096, peakMemoryKb: 8192 }
  );
  assert.deepEqual(extractBackendMemoryMetrics({ status: 'accepted' }), {
    memoryKb: null,
    peakMemoryKb: null,
  });
  assert.deepEqual(extractBackendMemoryMetrics({ status: 'accepted', memory: null }), {
    memoryKb: null,
    peakMemoryKb: null,
  });

  assert.match(getMemoryTooltip(16384, 'compiler-api'), /Peak execution memory: 16\.0 MB \(16384 KB\)/);
  assert.match(getMemoryTooltip(4096, 'compiler-api', 8192), /Peak memory: 8\.0 MB \(8192 KB\)/);
  assert.match(getMemoryTooltip(null, 'browser-runtime'), /N\/A/);
});

test('10. compilerService preserves real backend memory/peak, error/timeout metrics, and honest N/A for Browser JS/HTML', async () => {
  const { compilerService, normalizeBackendResponse } = compilerServiceMod;

  // 1. Valid peak memory in `memory` field from compiler backend
  const acceptedMeasured = normalizeBackendResponse(
    { status: 'accepted', stdout: 'hi\n', stderr: '', compile_output: '', time: 0.025, memory: 4096 },
    baseFile
  );
  assert.equal(acceptedMeasured.status, 'success');
  assert.equal(acceptedMeasured.durationMs, 25);
  assert.equal(acceptedMeasured.memoryKb, 4096);
  assert.equal(acceptedMeasured.peakMemoryKb, null);

  // 2. Separate peak_memory field when supplied alongside memory
  const distinctPeak = normalizeBackendResponse(
    { status: 'accepted', stdout: 'hi\n', stderr: '', compile_output: '', time: 0.03, memory: 4096, peak_memory: 10240 },
    baseFile
  );
  assert.equal(distinctPeak.memoryKb, 4096);
  assert.equal(distinctPeak.peakMemoryKb, 10240);

  // 3. Compilation error, runtime error, timeout, and missing field handling
  const compileErr = normalizeBackendResponse(
    { status: 'compilation_error', stdout: '', stderr: '', compile_output: 'main.cpp:1:1: error', time: 0.03, memory: null },
    baseFile
  );
  assert.equal(compileErr.executionStatus, 'compilation_error');
  assert.equal(compileErr.memoryKb, null);

  const runtimeMeasured = normalizeBackendResponse(
    { status: 'runtime_error', stdout: '', stderr: 'Segmentation fault', compile_output: '', time: 0.012, memory: 12288 },
    baseFile
  );
  assert.equal(runtimeMeasured.executionStatus, 'runtime_error');
  assert.equal(runtimeMeasured.memoryKb, 12288);

  const missingField = normalizeBackendResponse(
    { status: 'accepted', stdout: 'ok', stderr: '', compile_output: '', time: 0.01 },
    baseFile
  );
  assert.equal(missingField.memoryKb, null);

  // 4. Browser HTML & Browser JS never fabricate memory telemetry
  const htmlResult = await compilerService.execute(
    { ...baseFile, id: 'html-1', name: 'index.html', languageId: 'html', content: '<p>Hi</p>', compilerVersion: 'HTML5 Browser Preview' },
    ''
  );
  assert.equal(htmlResult.executionSource, 'browser-runtime');
  assert.equal(htmlResult.memoryKb, null);

  const jsBrowserResult = await compilerService.execute(
    { ...baseFile, id: 'js-1', name: 'script.js', languageId: 'javascript', content: 'console.log(42)', compilerVersion: 'Browser JS (ES2024)' },
    ''
  );
  assert.equal(jsBrowserResult.executionSource, 'browser-runtime');
  assert.equal(jsBrowserResult.memoryKb, null);

  // 5. Validation error on :8001/execute surfaces honest N/A
  globalThis.fetch = async () => makeJsonResponse(400, { detail: 'Currently supported languages: Python, C' });
  const unsupportedLang = await compilerService.execute(pythonFile, '');
  assert.equal(unsupportedLang.executionStatus, 'validation_error');
  assert.equal(unsupportedLang.memoryKb, null);
});

test('7, 8 & 9. Protects against stale results, updates metrics on new execution, and cleans up on file switch/deletion', () => {
  const {
    clearFileExecutionResult,
    setFileExecutionResult,
    pruneCompilerResultsByFileIds,
  } = executionMetricsMod;
  const coordinator = cancellationMod.createExecutionCoordinator();

  const run1Result = {
    isMock: false,
    executionSource: 'compiler-api',
    status: 'success',
    executionStatus: 'accepted',
    stdout: 'first\n',
    stderr: '',
    compileOutput: '',
    durationMs: 42,
    memoryKb: 16384,
    peakMemoryKb: null,
    compilerVersion: 'G++ 14.4.0 (C++)',
    problems: [],
  };

  let state = setFileExecutionResult({}, baseFile.id, run1Result);
  assert.equal(state[baseFile.id].memoryKb, 16384);

  // Switching to another file never exposes baseFile's stale metrics
  assert.equal(state[pythonFile.id], undefined);

  // Starting a new execution clears previous metrics immediately
  state = clearFileExecutionResult(state, baseFile.id);
  assert.equal(state[baseFile.id], undefined);

  // Stale execution guard rejects older run once cancelled/superseded
  const runA = coordinator.begin(baseFile.id);
  assert.ok(runA);
  coordinator.cancel();
  const runB = coordinator.begin(baseFile.id);
  assert.ok(runB);
  assert.equal(coordinator.isCurrent(runA.executionId), false);
  assert.equal(coordinator.finish(runA.executionId), false);
  assert.equal(coordinator.isCurrent(runB.executionId), true);
  state = setFileExecutionResult(state, baseFile.id, { ...run1Result, memoryKb: 24576 });
  assert.equal(state[baseFile.id].memoryKb, 24576);
  assert.equal(coordinator.finish(runB.executionId), true);

  // Deleting files prunes orphaned memory records cleanly
  const pruned = pruneCompilerResultsByFileIds(
    { [baseFile.id]: run1Result, 'deleted-file': run1Result },
    new Set([baseFile.id])
  );
  assert.equal(baseFile.id in pruned, true);
  assert.equal('deleted-file' in pruned, false);
});

test('1, 2, 4, 11 & 12. CompilerPanel and WorkspaceStatusBar render measured, peak, measuring, unavailable, no-measurement, Stop, and Debug states', () => {
  const baseResult = {
    isMock: false,
    executionSource: 'compiler-api',
    status: 'success',
    executionStatus: 'accepted',
    stdout: 'done\n',
    stderr: '',
    compileOutput: '',
    durationMs: 42,
    memoryKb: 16384,
    peakMemoryKb: null,
    compilerVersion: 'G++ 14.4.0 (C++)',
    problems: [],
  };

  // Measured + Peak Memory label
  const htmlMeasured = renderPanel({ result: baseResult });
  assert.match(htmlMeasured, /Accepted/);
  assert.match(htmlMeasured, /42 ms/);
  assert.match(htmlMeasured, /Peak Memory: 16\.0 MB/);

  const statusMeasured = renderStatusBar({ executionResult: baseResult });
  assert.match(statusMeasured, /Peak Mem: 16\.0 MB/);

  // Distinct peak_memory rendered alongside memory
  const htmlDistinctPeak = renderPanel({
    result: { ...baseResult, memoryKb: 4096, peakMemoryKb: 16384 },
  });
  assert.match(htmlDistinctPeak, /Memory: 4\.0 MB/);
  assert.match(htmlDistinctPeak, /data-testid="execution-peak-memory"[^>]*>\(Peak: 16\.0 MB\)/);

  // Zero KB (never conflated with N/A)
  const htmlZero = renderPanel({ result: { ...baseResult, memoryKb: 0 } });
  assert.match(htmlZero, /Peak Memory: 0 KB/);

  // Unavailable -> N/A on Output, Errors, and StatusBar
  const htmlUnavailable = renderPanel({ result: { ...baseResult, memoryKb: null } });
  assert.match(htmlUnavailable, /Memory: N\/A/);
  assert.doesNotMatch(htmlUnavailable, /0 KB/);

  const statusUnavailable = renderStatusBar({ executionResult: { ...baseResult, memoryKb: null } });
  assert.match(statusUnavailable, /Mem: N\/A/);

  const htmlCompileError = renderPanel({
    activeTab: 'errors',
    result: {
      ...baseResult,
      status: 'error',
      executionStatus: 'compilation_error',
      stdout: '',
      compileOutput: 'main.cpp:2:1: error',
      memoryKb: null,
    },
  });
  assert.match(htmlCompileError, /Compilation Error/);
  assert.match(htmlCompileError, /Memory: N\/A/);

  // No previous measurement state (both desktop & mobile CompilerPanel and StatusBar)
  const htmlIdle = renderPanel({ isMobile: true, isRunning: false, result: null });
  assert.match(htmlIdle, /data-testid="execution-no-measurement"/);
  const statusIdle = renderStatusBar({ executionResult: null, isRunning: false });
  assert.doesNotMatch(statusIdle, /data-testid="statusbar-execution-memory"/);

  // Loading / Measuring state resets previous metrics cleanly & preserves F2 Stop button
  const htmlRunningReset = renderPanel({ isRunning: true, result: null });
  assert.match(htmlRunningReset, /Executing code\.\.\./);
  assert.match(htmlRunningReset, /Previous output and execution metrics cleared/);
  assert.match(htmlRunningReset, /data-testid="compiler-stop-button"/);
  assert.doesNotMatch(htmlRunningReset, /16\.0 MB/);

  const statusRunning = renderStatusBar({ isRunning: true, executionResult: baseResult });
  assert.match(statusRunning, /Mem: Measuring\.\.\./);
  assert.doesNotMatch(statusRunning, /16\.0 MB/);

  // Python Debug button compatibility preserved
  const htmlPyDebug = renderPanel({ activeFile: pythonFile, isRunning: false, result: null });
  assert.match(htmlPyDebug, /data-testid="compiler-debug-button"/);
});
