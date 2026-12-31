import {
  AlertCircle,
  Bug,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  Info,
  PanelRightClose,
  Play,
  Plus,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import {
  CLIENT_CANCELLED_NOTICE,
  compilerService,
  isRemoteCompiledFile,
} from '../../services/compilerService';
import type {
  CompilerExecutionStatus,
  CompilerRunResult,
  CompilerTab,
  DebugExecutionStatus,
  DebugSessionResult,
  WorkspaceFile,
} from '../../types/workspace';
import {
  isDebugSupportedLanguage,
  MAX_BREAKPOINTS,
  MAX_BREAKPOINT_LINE,
} from '../../utils/debugger';
import { formatMemoryValue, getMemoryTooltip } from '../../utils/executionMetrics';
import { getLanguageById } from '../../utils/languages';
import { Spinner } from '../ui';

const EXECUTION_STATUS_LABELS: Record<CompilerExecutionStatus, string> = {
  idle: 'Ready',
  accepted: 'Accepted',
  cancelled: 'Cancelled (Client)',
  compilation_error: 'Compilation Error',
  runtime_error: 'Runtime Error',
  time_limit_exceeded: 'Time Limit Exceeded',
  docker_unavailable: 'Docker Unavailable',
  service_unavailable: 'Service Unavailable',
  validation_error: 'Validation Error',
  timeout: 'Request Timeout',
  invalid_response: 'Invalid Response',
  internal_error: 'Execution Failed',
};

const DEBUG_STATUS_LABELS: Record<DebugExecutionStatus, string> = {
  idle: 'Ready',
  accepted: 'Completed',
  runtime_error: 'Runtime Error',
  time_limit_exceeded: 'Timed Out',
  docker_unavailable: 'Docker Unavailable',
  service_unavailable: 'Service Unavailable',
  endpoint_unavailable: 'Endpoint Unavailable',
  unauthorized: 'Unauthorized',
  validation_error: 'Validation Error',
  unsupported_language: 'Unsupported Language',
  timeout: 'Request Timeout',
  invalid_response: 'Invalid Response',
  internal_error: 'Debug Failed',
};

interface CompilerPanelProps {
  activeFile: WorkspaceFile | null;
  activeTab: CompilerTab;
  stdin: string;
  accessToken?: string | null;
  isRunning: boolean;
  isStopping?: boolean;
  isDebugging?: boolean;
  result: CompilerRunResult | null;
  breakpoints?: readonly number[];
  debugResult?: DebugSessionResult | null;
  selectedDebugStep?: number;
  breakpointError?: string | null;
  width?: number;
  isMobile?: boolean;
  onSelectTab: (tab: CompilerTab) => void;
  onChangeCompilerVersion: (version: string) => void;
  onChangeStdin: (stdin: string) => void;
  onRun: () => void;
  onStop?: () => void;
  onDebug?: () => void;
  onToggleBreakpoint?: (line: number) => void;
  onClearBreakpoints?: () => void;
  onSelectDebugStep?: (stepIndex: number) => void;
  onClearOutput: () => void;
  onClearDebugOutput?: () => void;
  onCollapse?: () => void;
}

export default function CompilerPanel({
  activeFile,
  activeTab,
  stdin,
  accessToken,
  isRunning,
  isStopping = false,
  isDebugging = false,
  result,
  breakpoints = [],
  debugResult = null,
  selectedDebugStep = 0,
  breakpointError = null,
  width,
  isMobile = false,
  onSelectTab,
  onChangeCompilerVersion,
  onChangeStdin,
  onRun,
  onStop,
  onDebug,
  onToggleBreakpoint,
  onClearBreakpoints,
  onSelectDebugStep,
  onClearOutput,
  onClearDebugOutput,
  onCollapse,
}: CompilerPanelProps) {
  const selectId = useId();
  const [showAdapterInfo, setShowAdapterInfo] = useState(false);
  const [breakpointLineInput, setBreakpointLineInput] = useState('');
  const [remoteLanguages, setRemoteLanguages] = useState<string[] | null>(null);
  const [engineReachable, setEngineReachable] = useState<boolean | null>(null);
  const language = activeFile ? getLanguageById(activeFile.languageId) : null;
  const isPythonDebugSupported = activeFile ? isDebugSupportedLanguage(activeFile.languageId) : false;
  const activeDebugEvent =
    debugResult && debugResult.events.length > 0
      ? debugResult.events[Math.min(Math.max(0, selectedDebugStep), debugResult.events.length - 1)]
      : null;
  const errorCount =
    result?.problems.length ||
    (result?.compileOutput?.trim() ? 1 : 0) + (result?.stderr?.trim() ? 1 : 0);
  const isCompilerConfigured = compilerService.isCompilerEngineConfigured();
  const compilerEngineUrl = compilerService.getCompilerEngineUrl();

  useEffect(() => {
    setBreakpointLineInput('');
  }, [activeFile?.id]);

  useEffect(() => {
    if (!isCompilerConfigured) {
      setEngineReachable(null);
      setRemoteLanguages(null);
      return;
    }
    let active = true;
    compilerService
      .fetchSupportedLanguages({ accessToken })
      .then((langs) => {
        if (!active) return;
        setRemoteLanguages(langs);
        setEngineReachable(true);
      })
      .catch(() => {
        if (!active) return;
        setEngineReachable(false);
      });
    return () => {
      active = false;
    };
  }, [isCompilerConfigured, accessToken]);

  const renderExecutionMetaStrip = (runResult: CompilerRunResult) => {
    const primaryMemoryKb = runResult.memoryKb ?? runResult.peakMemoryKb ?? null;
    const memoryText = formatMemoryValue(primaryMemoryKb);
    const hasDistinctPeak =
      typeof runResult.peakMemoryKb === 'number' &&
      Number.isFinite(runResult.peakMemoryKb) &&
      runResult.peakMemoryKb >= 0 &&
      runResult.peakMemoryKb !== runResult.memoryKb;
    const memoryLabel =
      typeof runResult.memoryKb === 'number' &&
      !hasDistinctPeak &&
      runResult.executionSource === 'compiler-api'
        ? `Peak Memory: ${memoryText}`
        : `Memory: ${memoryText}`;
    const peakText = hasDistinctPeak ? formatMemoryValue(runResult.peakMemoryKb) : null;
    const memoryTitle = getMemoryTooltip(
      runResult.memoryKb,
      runResult.executionSource,
      runResult.peakMemoryKb
    );

    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2.5 py-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-medium">
          {runResult.status === 'success' ? (
            <CheckCircle2
              className="h-3.5 w-3.5 text-[var(--ide-accent-bright)]"
              aria-hidden="true"
            />
          ) : (
            <AlertCircle
              className={`h-3.5 w-3.5 ${
                runResult.executionStatus === 'cancelled'
                  ? 'text-[var(--ide-warn)]'
                  : 'text-[var(--ide-danger)]'
              }`}
              aria-hidden="true"
            />
          )}
          <span
            className={
              runResult.status === 'success'
                ? 'text-[var(--ide-accent-bright)]'
                : runResult.executionStatus === 'cancelled'
                  ? 'text-[var(--ide-warn)]'
                  : 'text-[var(--ide-danger)]'
            }
          >
            {EXECUTION_STATUS_LABELS[runResult.executionStatus]}
          </span>
        </span>

        <div className="flex flex-wrap items-center gap-2.5 text-[var(--ide-muted)]">
          {runResult.durationMs !== null ? (
            <span className="inline-flex items-center gap-1" title="Execution duration">
              <Clock className="h-3 w-3" aria-hidden="true" />
              <span>{runResult.durationMs} ms</span>
            </span>
          ) : null}

          <span
            data-testid="execution-memory"
            aria-label={
              peakText
                ? `Memory usage: ${memoryText}, Peak memory: ${peakText}`
                : `Memory usage: ${memoryText}`
            }
            title={memoryTitle}
            className="inline-flex items-center gap-1"
          >
            <Cpu className="h-3 w-3" aria-hidden="true" />
            <span>{memoryLabel}</span>
            {peakText ? (
              <span data-testid="execution-peak-memory" className="text-[var(--ide-subtle)]">
                (Peak: {peakText})
              </span>
            ) : null}
          </span>
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label="Compiler panel"
      style={!isMobile && width ? { width: `${width}px` } : undefined}
      className={`flex shrink-0 flex-col rounded-lg border border-[var(--ide-border)] bg-[var(--ide-surface)] ${
        isMobile ? 'h-full w-full' : 'h-full min-w-[270px]'
      }`}
    >
      {/* Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--ide-border)] px-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ide-text)]">
          <Terminal className="h-4 w-4 text-[var(--ide-accent-bright)]" aria-hidden="true" />
          <span>Compiler</span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowAdapterInfo((prev) => !prev)}
            title="Compiler adapter details"
            aria-label="Compiler adapter details"
            aria-expanded={showAdapterInfo}
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {onCollapse ? (
            <button
              type="button"
              onClick={onCollapse}
              title="Collapse Compiler panel"
              aria-label="Collapse Compiler panel"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {showAdapterInfo ? (
        <div className="border-b border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-3 py-2 text-[11px] leading-relaxed text-[var(--ide-muted)]">
          {isCompilerConfigured ? (
            <>
              <div>
                C, C++, Python, Java, PHP, Ruby, Go, and Node.js JS execute on the isolated Compiler
                Engine (
                <code className="font-mono text-[10.5px] text-[var(--ide-text)]">
                  {compilerEngineUrl}
                </code>
                ). HTML/CSS and Browser JS run directly in your browser.
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span>Engine Status:</span>
                {engineReachable === true ? (
                  <span className="text-[var(--ide-accent-bright)]">
                    Online ({remoteLanguages?.length ? remoteLanguages.join(', ') : 'connected'})
                  </span>
                ) : engineReachable === false ? (
                  <span className="text-[var(--ide-danger)]">
                    Unreachable — check Compiler Engine on port 8001
                  </span>
                ) : (
                  <span>Checking...</span>
                )}
              </div>
              {engineReachable === true &&
              remoteLanguages &&
              activeFile &&
              isRemoteCompiledFile(activeFile) &&
              !remoteLanguages.includes(activeFile.languageId) ? (
                <p className="mt-1 text-[var(--ide-warn)]">
                  Warning: runtime &quot;{activeFile.languageId}&quot; was not reported by GET
                  /languages (Docker image may not be pulled locally).
                </p>
              ) : null}
            </>
          ) : (
            <>
              Compiler API is not configured (<code>VITE_COMPILER_API_BASE_URL</code> unset).
              HTML, CSS and Browser JS can still run in your browser.
            </>
          )}
        </div>
      ) : null}

      {/* Version Selector + Run */}
      <div className="border-b border-[var(--ide-border)] p-3">
        <label
          htmlFor={selectId}
          className="mb-1.5 block text-[11px] font-medium text-[var(--ide-muted)]"
        >
          Compiler Version
        </label>

        <div className="flex items-center gap-2">
          <select
            id={selectId}
            disabled={!language}
            value={activeFile?.compilerVersion ?? ''}
            onChange={(e) => onChangeCompilerVersion(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2.5 text-xs font-medium text-[var(--ide-text)] focus:border-[var(--ide-accent-bright)] focus:outline-none disabled:opacity-50"
          >
            {language ? (
              language.compilers.map((compiler) => (
                <option key={compiler} value={compiler}>
                  {compiler}
                </option>
              ))
            ) : (
              <option value="">No file selected</option>
            )}
          </select>

          <button
            type="button"
            disabled={!activeFile || isRunning || isDebugging}
            onClick={onRun}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[var(--ide-accent-bright)] px-3.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ide-accent-bright)] disabled:cursor-not-allowed disabled:opacity-55"
          >
            {isRunning ? (
              <>
                <Spinner size="sm" label="Running code" className="[&_svg]:text-white" />
                <span>Running</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Run</span>
              </>
            )}
          </button>

          {activeFile && isPythonDebugSupported && onDebug ? (
            <button
              type="button"
              disabled={isRunning || isDebugging}
              onClick={onDebug}
              title="Run Python sandboxed breakpoint trace via POST /debug"
              aria-label="Debug Python file"
              data-testid="compiler-debug-button"
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[var(--ide-warn)]/45 bg-[var(--ide-warn-soft)] px-3 text-xs font-semibold text-[var(--ide-warn)] transition-colors hover:bg-[var(--ide-warn)]/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ide-warn)] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {isDebugging ? (
                <>
                  <Spinner size="sm" label="Debugging Python" />
                  <span>Debugging</span>
                </>
              ) : (
                <>
                  <Bug className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Debug</span>
                </>
              )}
            </button>
          ) : null}

          {isRunning && onStop ? (
            <button
              type="button"
              disabled={isStopping}
              onClick={onStop}
              title="Stop active execution request (aborts client HTTP request; does not terminate server-side execution)"
              aria-label="Stop execution"
              data-testid="compiler-stop-button"
              className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-[var(--ide-danger)]/45 bg-[var(--ide-danger-soft)] px-3 text-xs font-semibold text-[var(--ide-danger)] transition-colors hover:bg-[var(--ide-danger)]/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ide-danger)] disabled:cursor-not-allowed disabled:opacity-55"
            >
              <Square className="h-3 w-3 fill-current" aria-hidden="true" />
              <span>{isStopping ? 'Stopping' : 'Stop'}</span>
            </button>
          ) : null}
        </div>
        {activeFile && !['html', 'css'].includes(activeFile.languageId) ? (
          <div className="mt-3 flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="compiler-stdin"
                className="text-xs font-medium text-[var(--ide-muted)]"
              >
                Input before running (stdin)
              </label>
              {stdin ? (
                <button
                  type="button"
                  onClick={() => onChangeStdin('')}
                  className="text-[11px] text-[var(--ide-muted)] hover:text-[var(--ide-text)]"
                >
                  Clear
                </button>
              ) : null}
            </div>
            <textarea
              id="compiler-stdin"
              value={stdin}
              onChange={(e) => onChangeStdin(e.target.value)}
              placeholder="e.g. 7 5"
              rows={activeTab === 'input' ? 6 : 2}
              className="resize-y rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] p-2.5 font-mono text-xs text-[var(--ide-text)] placeholder:text-[var(--ide-subtle)] focus:border-[var(--ide-accent-bright)] focus:outline-none"
            />
            {activeTab === 'input' && (
              <p className="text-[11px] text-[var(--ide-subtle)]">
                {activeFile.languageId === 'javascript' && activeFile.compilerVersion.startsWith('Browser JS')
                  ? 'Use prompt(), readline(), or stdin. For process.stdin or fs.readFileSync(0), select Node.js.'
                  : 'Enter all input before running. Each run starts reading from the first line.'}
              </p>
            )}
          </div>
        ) : null}

      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Compiler views"
        className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--ide-border)] px-2"
      >
        <div className="flex h-full items-center">
          {(
            [
              { id: 'output', label: 'Output' },
              ...(activeFile && !['html', 'css'].includes(activeFile.languageId)
                ? [{ id: 'input', label: 'Input' } as const]
                : []),
              { id: 'errors', label: errorCount > 0 ? `Errors (${errorCount})` : 'Errors' },
              ...(isPythonDebugSupported
                ? [
                    {
                      id: 'debug' as const,
                      label:
                        debugResult && debugResult.events.length > 0
                          ? `Debug (${debugResult.events.length})`
                          : 'Debug',
                    },
                  ]
                : []),
            ] as const
          ).map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tab.id)}
                className={`relative flex h-full items-center px-3 text-xs font-medium transition-colors ${
                  isActive
                    ? 'text-[var(--ide-text)]'
                    : 'text-[var(--ide-muted)] hover:text-[var(--ide-text)]'
                }`}
              >
                <span>{tab.label}</span>
                {isActive ? (
                  <span
                    className="absolute inset-x-1.5 bottom-0 h-[2px] bg-[var(--ide-accent-bright)]"
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        {activeTab === 'debug' && debugResult && onClearDebugOutput ? (
          <button
            type="button"
            onClick={onClearDebugOutput}
            title="Clear debug trace"
            aria-label="Clear debug trace"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : activeTab !== 'debug' && result ? (
          <button
            type="button"
            onClick={onClearOutput}
            title="Clear compiler output"
            aria-label="Clear compiler output"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Tab Body */}
      <div className="cs-ide-scroll flex-1 overflow-auto p-3 text-left">
        {activeTab === 'output' ? (
          isRunning && !result ? (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-2 px-4 text-center">
              <Spinner size="md" label="Executing code" />
              <p className="text-sm font-medium text-[var(--ide-text)]">Executing code...</p>
              <p className="text-xs text-[var(--ide-muted)]">
                Previous output and execution metrics cleared. Measuring timing and memory...
              </p>
            </div>
          ) : !result ? (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center px-4 text-center">
              <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--ide-border-strong)] bg-[var(--ide-surface-2)] text-[var(--ide-muted)]">
                <Terminal className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="text-sm font-medium text-[var(--ide-text)]">
                Run your code to see output here
              </p>
              <p
                data-testid="execution-no-measurement"
                className="mt-1 text-xs text-[var(--ide-subtle)]"
              >
                No previous timing or memory measurement for this file.
              </p>
              <p className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-xs text-[var(--ide-muted)]">
                <span>Click the Run button or press</span>
                <kbd className="rounded border border-[var(--ide-border-strong)] bg-[var(--ide-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ide-text)]">
                  Ctrl
                </kbd>
                <span>+</span>
                <kbd className="rounded border border-[var(--ide-border-strong)] bg-[var(--ide-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ide-text)]">
                  Enter
                </kbd>
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {/* Execution Status + Timing + Memory */}
              {renderExecutionMetaStrip(result)}

              {result.executionStatus === 'cancelled' ? (
                <div
                  data-testid="execution-cancelled-banner"
                  className="rounded-md border border-[var(--ide-warn)]/35 bg-[var(--ide-warn-soft)] px-2.5 py-1.5 text-[11px] text-[var(--ide-warn)]"
                >
                  {result.stderr || CLIENT_CANCELLED_NOTICE}
                </div>
              ) : result.executionSource === 'mock-adapter' ? (
                <div className="rounded-md border border-[var(--ide-warn)]/35 bg-[var(--ide-warn-soft)] px-2.5 py-1.5 text-[11px] text-[var(--ide-warn)]">
                  Compiler engine URL is not configured.
                </div>
              ) : result.executionSource === 'browser-runtime' ? (
                <div className="rounded-md border border-[var(--ide-accent-border)] bg-[var(--ide-accent-soft)] px-2.5 py-1.5 text-[11px] text-[var(--ide-accent-bright)]">
                  Browser runtime execution — evaluated directly in your browser.
                </div>
              ) : null}

              {result.previewHtml ? (
                <div className="overflow-hidden rounded-md border border-[var(--ide-border)] bg-white">
                  <iframe
                    title="Local HTML/CSS preview"
                    sandbox={activeFile?.languageId === 'css' ? '' : 'allow-scripts'}
                    srcDoc={result.previewHtml}
                    className="h-52 w-full border-0"
                  />
                </div>
              ) : null}

              <pre className="cs-ide-scroll overflow-x-auto rounded-md border border-[var(--ide-border)] bg-[var(--ide-terminal-bg)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ide-terminal-text)]">
                {result.stdout ||
                  (result.executionStatus === 'cancelled'
                    ? '(Execution request cancelled in browser)'
                    : result.compileOutput || result.stderr
                      ? 'See Errors tab for details.'
                      : '(No output)')}
              </pre>
              {result.stderr && result.status === 'success' && (
                <pre className="whitespace-pre-wrap break-words font-mono text-xs">{result.stderr}</pre>
              )}
            </div>
          )
        ) : null}

        {activeTab === 'errors' ? (
          isRunning && !result ? (
            <div className="flex h-full min-h-[180px] flex-col items-center justify-center gap-2 px-4 text-center">
              <Spinner size="md" label="Executing code" />
              <p className="text-xs font-medium text-[var(--ide-text)]">Executing code...</p>
              <p className="text-[11px] text-[var(--ide-muted)]">
                Previous diagnostics and metrics cleared.
              </p>
            </div>
          ) : !result || (result.status === 'success' && !result.stderr && !result.compileOutput && result.problems.length === 0) ? (
            <div className="flex h-full min-h-[180px] flex-col items-center justify-center px-4 text-center">
              <CheckCircle2
                className="mb-2 h-6 w-6 text-[var(--ide-accent-bright)]"
                aria-hidden="true"
              />
              <p className="text-xs font-medium text-[var(--ide-text)]">No compilation errors</p>
              <p className="mt-1 text-[11px] text-[var(--ide-muted)]">
                Diagnostics and runtime errors will appear here after execution.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {renderExecutionMetaStrip(result)}

              {result.status === 'error' && !result.stderr && !result.compileOutput && !result.problems.length && (
                <p className="text-xs text-[var(--ide-danger)]">Execution failed without diagnostics.</p>
              )}
              {result.stdout && (
                <div className="space-y-1">
                  <p className="text-xs text-[var(--ide-muted)]">Program output</p>
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs">{result.stdout}</pre>
                </div>
              )}
              {result.compileOutput ? (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold tracking-wide text-[var(--ide-muted)] uppercase">
                    Compilation Output
                  </p>
                  <pre className="cs-ide-scroll overflow-x-auto rounded-md border border-[var(--ide-danger)]/40 bg-[var(--ide-danger-soft)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ide-danger)]">
                    {result.compileOutput}
                  </pre>
                </div>
              ) : null}

              {result.stderr ? (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold tracking-wide text-[var(--ide-muted)] uppercase">
                    Runtime Error / Diagnostics
                  </p>
                  <pre className="cs-ide-scroll overflow-x-auto rounded-md border border-[var(--ide-danger)]/40 bg-[var(--ide-danger-soft)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ide-danger)]">
                    {result.stderr}
                  </pre>
                </div>
              ) : null}

              {!result.compileOutput && !result.stderr && result.problems.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold tracking-wide text-[var(--ide-muted)] uppercase">
                    Diagnostics
                  </p>
                  <pre className="cs-ide-scroll overflow-x-auto rounded-md border border-[var(--ide-danger)]/40 bg-[var(--ide-danger-soft)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ide-danger)]">
                    {result.problems
                      .map((p) => `${p.fileName}:${p.line}:${p.column}: ${p.message}`)
                      .join('\n')}
                  </pre>
                </div>
              ) : null}
            </div>
          )
        ) : null}

        {activeTab === 'debug' && isPythonDebugSupported ? (
          <div className="space-y-3" data-testid="python-debug-panel">
            {/* Breakpoint Controls (Python only) */}
            <div className="space-y-2 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wide text-[var(--ide-muted)] uppercase">
                  Breakpoints ({breakpoints.length}/{MAX_BREAKPOINTS})
                </span>
                {breakpoints.length > 0 && onClearBreakpoints ? (
                  <button
                    type="button"
                    onClick={onClearBreakpoints}
                    className="text-[11px] text-[var(--ide-muted)] hover:text-[var(--ide-text)]"
                  >
                    Clear all
                  </button>
                ) : null}
              </div>

              {onToggleBreakpoint ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = Number(breakpointLineInput.trim());
                    onToggleBreakpoint(Number.isFinite(parsed) ? parsed : Number.NaN);
                    setBreakpointLineInput('');
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="number"
                    min={1}
                    max={MAX_BREAKPOINT_LINE}
                    step={1}
                    value={breakpointLineInput}
                    onChange={(e) => setBreakpointLineInput(e.target.value)}
                    placeholder="Line # (e.g. 4)"
                    aria-label="Add breakpoint line"
                    className="h-7 min-w-0 flex-1 rounded border border-[var(--ide-border)] bg-[var(--ide-surface)] px-2 text-xs text-[var(--ide-text)] placeholder:text-[var(--ide-subtle)] focus:border-[var(--ide-accent-bright)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    data-testid="add-breakpoint-button"
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[var(--ide-border-strong)] bg-[var(--ide-surface)] px-2 text-[11px] font-medium text-[var(--ide-text)] hover:bg-[var(--ide-surface-hover)]"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    <span>Add</span>
                  </button>
                </form>
              ) : null}

              {breakpointError ? (
                <p
                  role="alert"
                  data-testid="breakpoint-validation-error"
                  className="text-[11px] text-[var(--ide-danger)]"
                >
                  {breakpointError}
                </p>
              ) : null}

              {breakpoints.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {breakpoints.map((line) => (
                    <span
                      key={line}
                      data-testid={`breakpoint-chip-${line}`}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--ide-danger)]/40 bg-[var(--ide-danger-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--ide-danger)]"
                    >
                      <span>Line {line}</span>
                      {onToggleBreakpoint ? (
                        <button
                          type="button"
                          onClick={() => onToggleBreakpoint(line)}
                          aria-label={`Remove breakpoint at line ${line}`}
                          className="rounded-full p-0.5 hover:bg-[var(--ide-danger)]/20"
                        >
                          <X className="h-2.5 w-2.5" aria-hidden="true" />
                        </button>
                      ) : null}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-[var(--ide-subtle)]">
                  Click the Monaco editor gutter or enter a line number to inspect locals at specific Python lines. With 0 breakpoints, executed Python lines are traced sequentially.
                </p>
              )}
            </div>

            {/* Active Debug Execution Spinner / Empty / Result */}
            {isDebugging && !debugResult ? (
              <div className="flex min-h-[150px] flex-col items-center justify-center gap-2 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] p-4 text-center">
                <Spinner size="md" label="Debugging Python script" />
                <p className="text-xs font-medium text-[var(--ide-text)]">
                  Running sandboxed Python trace...
                </p>
                <p className="text-[11px] text-[var(--ide-muted)]">
                  Capturing breakpoint hits and local variables via POST /debug.
                </p>
              </div>
            ) : !debugResult ? (
              <div className="flex min-h-[150px] flex-col items-center justify-center rounded-md border border-dashed border-[var(--ide-border-strong)] p-4 text-center">
                <Bug className="mb-2 h-6 w-6 text-[var(--ide-warn)]" aria-hidden="true" />
                <p className="text-xs font-medium text-[var(--ide-text)]">
                  Python Scripted Debugger Ready
                </p>
                <p className="mt-1 text-[11px] text-[var(--ide-muted)]">
                  Click <strong>Debug</strong> to run a non-interactive Python trace inside the sandbox and inspect line-by-line variables.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5" data-testid="debug-session-result">
                {/* Status Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2.5 py-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {debugResult.status === 'success' ? (
                      <CheckCircle2
                        className="h-3.5 w-3.5 text-[var(--ide-accent-bright)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertCircle
                        className={`h-3.5 w-3.5 ${
                          debugResult.executionStatus === 'endpoint_unavailable' ||
                          debugResult.executionStatus === 'time_limit_exceeded' ||
                          debugResult.executionStatus === 'timeout'
                            ? 'text-[var(--ide-warn)]'
                            : 'text-[var(--ide-danger)]'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <span
                      data-testid="debug-status-label"
                      className={
                        debugResult.status === 'success'
                          ? 'text-[var(--ide-accent-bright)]'
                          : debugResult.executionStatus === 'endpoint_unavailable' ||
                              debugResult.executionStatus === 'time_limit_exceeded' ||
                              debugResult.executionStatus === 'timeout'
                            ? 'text-[var(--ide-warn)]'
                            : 'text-[var(--ide-danger)]'
                      }
                    >
                      {DEBUG_STATUS_LABELS[debugResult.executionStatus]}
                    </span>
                  </span>

                  {debugResult.durationMs !== null ? (
                    <span className="inline-flex items-center gap-1 text-[var(--ide-muted)]">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      <span>{debugResult.durationMs} ms</span>
                    </span>
                  ) : null}
                </div>

                {debugResult.executionStatus === 'endpoint_unavailable' ? (
                  <div
                    data-testid="debug-unavailable-banner"
                    className="rounded-md border border-[var(--ide-warn)]/35 bg-[var(--ide-warn-soft)] px-2.5 py-2 text-[11px] leading-relaxed text-[var(--ide-warn)]"
                  >
                    {debugResult.stderr}
                  </div>
                ) : null}

                {/* Trace Navigation + Active Event + Variables */}
                {debugResult.events.length > 0 && activeDebugEvent ? (
                  <>
                    <div className="space-y-2 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 text-xs font-medium text-[var(--ide-text)]">
                          <span>
                            Step {activeDebugEvent.step}/{debugResult.events.length}
                          </span>
                          <span className="mx-1.5 text-[var(--ide-subtle)]">·</span>
                          <span className="font-mono text-[11px] text-[var(--ide-accent-bright)]">
                            Line {activeDebugEvent.line}
                          </span>
                          <span className="mx-1.5 text-[var(--ide-subtle)]">·</span>
                          <span className="font-mono text-[11px] text-[var(--ide-muted)]">
                            {activeDebugEvent.function}
                          </span>
                        </div>

                        {onSelectDebugStep ? (
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={selectedDebugStep <= 0}
                              onClick={() => onSelectDebugStep(Math.max(0, selectedDebugStep - 1))}
                              aria-label="Previous trace step"
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--ide-border)] bg-[var(--ide-surface)] text-[var(--ide-text)] hover:bg-[var(--ide-surface-hover)] disabled:opacity-40"
                            >
                              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={selectedDebugStep >= debugResult.events.length - 1}
                              onClick={() =>
                                onSelectDebugStep(
                                  Math.min(debugResult.events.length - 1, selectedDebugStep + 1)
                                )
                              }
                              aria-label="Next trace step"
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--ide-border)] bg-[var(--ide-surface)] text-[var(--ide-text)] hover:bg-[var(--ide-surface-hover)] disabled:opacity-40"
                            >
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ) : null}
                      </div>

                      {/* Local Variables Inspector */}
                      <div className="space-y-1">
                        <p className="text-[10.5px] font-semibold tracking-wide text-[var(--ide-muted)] uppercase">
                          Local Variables
                        </p>
                        {Object.keys(activeDebugEvent.locals).length > 0 ? (
                          <div
                            data-testid="debug-variables-table"
                            className="max-h-40 overflow-y-auto rounded border border-[var(--ide-border)] bg-[var(--ide-surface)]"
                          >
                            <table className="w-full text-left font-mono text-[11px]">
                              <tbody>
                                {Object.entries(activeDebugEvent.locals).map(([name, val]) => (
                                  <tr
                                    key={name}
                                    className="border-b border-[var(--ide-border)] last:border-b-0"
                                  >
                                    <td className="px-2 py-1 font-semibold text-[var(--ide-accent-bright)]">
                                      {name}
                                    </td>
                                    <td className="px-2 py-1 break-all text-[var(--ide-text)]">
                                      {val}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <p className="text-[11px] text-[var(--ide-subtle)]">
                            (No local variables in scope at this step)
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Execution Trace List */}
                    <div className="space-y-1">
                      <p className="text-[11px] font-semibold tracking-wide text-[var(--ide-muted)] uppercase">
                        Execution Trace
                      </p>
                      <div className="cs-ide-scroll max-h-44 space-y-1 overflow-y-auto rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] p-1.5">
                        {debugResult.events.map((evt, idx) => {
                          const isSelected = idx === selectedDebugStep;
                          return (
                            <button
                              key={`${evt.step}-${evt.line}-${idx}`}
                              type="button"
                              data-testid="debug-trace-step"
                              onClick={() => onSelectDebugStep?.(idx)}
                              className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left font-mono text-[11px] transition-colors ${
                                isSelected
                                  ? 'bg-[var(--ide-accent-soft)] text-[var(--ide-text)]'
                                  : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
                              }`}
                            >
                              <span>
                                #{evt.step} Line {evt.line} ({evt.function})
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                                  evt.event === 'exception'
                                    ? 'bg-[var(--ide-danger-soft)] text-[var(--ide-danger)]'
                                    : evt.event === 'breakpoint'
                                      ? 'bg-[var(--ide-warn-soft)] text-[var(--ide-warn)]'
                                      : 'bg-[var(--ide-surface)] text-[var(--ide-muted)]'
                                }`}
                              >
                                {evt.event}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                ) : debugResult.status === 'success' ? (
                  <p className="text-[11px] text-[var(--ide-muted)]">
                    Debug session completed with 0 captured trace events.
                  </p>
                ) : null}

                {debugResult.stdout ? (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold tracking-wide text-[var(--ide-muted)] uppercase">
                      Debug Stdout
                    </p>
                    <pre className="cs-ide-scroll overflow-x-auto rounded-md border border-[var(--ide-border)] bg-[var(--ide-terminal-bg)] p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ide-terminal-text)]">
                      {debugResult.stdout}
                    </pre>
                  </div>
                ) : null}

                {debugResult.stderr &&
                debugResult.executionStatus !== 'endpoint_unavailable' ? (
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold tracking-wide text-[var(--ide-muted)] uppercase">
                      Debug Stderr / Runtime Error
                    </p>
                    <pre className="cs-ide-scroll overflow-x-auto rounded-md border border-[var(--ide-danger)]/40 bg-[var(--ide-danger-soft)] p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ide-danger)]">
                      {debugResult.stderr}
                    </pre>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}
