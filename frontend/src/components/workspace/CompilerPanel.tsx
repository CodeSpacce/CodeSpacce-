import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
  Info,
  PanelRightClose,
  Play,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useId, useState } from 'react';
import { compilerService } from '../../services/compilerService';
import type {
  CompilerExecutionStatus,
  CompilerRunResult,
  CompilerTab,
  WorkspaceFile,
} from '../../types/workspace';
import { getLanguageById } from '../../utils/languages';
import { Spinner } from '../ui';

const EXECUTION_STATUS_LABELS: Record<CompilerExecutionStatus, string> = {
  idle: 'Ready',
  accepted: 'Accepted',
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

function formatMemoryValue(memoryKb: number): string {
  if (memoryKb >= 1024) {
    return `${(memoryKb / 1024).toFixed(1)} MB`;
  }
  return `${memoryKb} KB`;
}

interface CompilerPanelProps {
  activeFile: WorkspaceFile | null;
  activeTab: CompilerTab;
  stdin: string;
  isRunning: boolean;
  result: CompilerRunResult | null;
  width?: number;
  isMobile?: boolean;
  onSelectTab: (tab: CompilerTab) => void;
  onChangeCompilerVersion: (version: string) => void;
  onChangeStdin: (stdin: string) => void;
  onRun: () => void;
  onClearOutput: () => void;
  onCollapse?: () => void;
}

export default function CompilerPanel({
  activeFile,
  activeTab,
  stdin,
  isRunning,
  result,
  width,
  isMobile = false,
  onSelectTab,
  onChangeCompilerVersion,
  onChangeStdin,
  onRun,
  onClearOutput,
  onCollapse,
}: CompilerPanelProps) {
  const selectId = useId();
  const [showAdapterInfo, setShowAdapterInfo] = useState(false);
  const language = activeFile ? getLanguageById(activeFile.languageId) : null;
  const errorCount =
    result?.problems.length ||
    (result?.compileOutput?.trim() ? 1 : 0) + (result?.stderr?.trim() ? 1 : 0);
  const isCompilerConfigured = compilerService.isCompilerEngineConfigured();
  const compilerEngineUrl = compilerService.getCompilerEngineUrl();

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
              C, C++, Python, and Java execute on the isolated Compiler Engine (
              <code className="font-mono text-[10.5px] text-[var(--ide-text)]">
                {compilerEngineUrl}
              </code>
              ). HTML/CSS and Browser JS run directly in your browser.
            </>
          ) : (
            <>
              Compiler API is not configured (<code>VITE_COMPILER_API_BASE_URL</code> unset).
              Compiled languages use the local mock adapter; HTML/CSS and Browser JS run in your
              browser.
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
            disabled={!activeFile || isRunning}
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
        </div>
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
              { id: 'input', label: 'Input' },
              { id: 'errors', label: errorCount > 0 ? `Errors (${errorCount})` : 'Errors' },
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

        {result ? (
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
          !result ? (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center px-4 text-center">
              <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--ide-border-strong)] bg-[var(--ide-surface-2)] text-[var(--ide-muted)]">
                <Terminal className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="text-sm font-medium text-[var(--ide-text)]">
                Run your code to see output here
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
              {/* Execution Status + Timing + Memory (when supplied) */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2.5 py-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  {result.status === 'success' ? (
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-[var(--ide-accent-bright)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertCircle
                      className="h-3.5 w-3.5 text-[var(--ide-danger)]"
                      aria-hidden="true"
                    />
                  )}
                  <span
                    className={
                      result.status === 'success'
                        ? 'text-[var(--ide-accent-bright)]'
                        : 'text-[var(--ide-danger)]'
                    }
                  >
                    {EXECUTION_STATUS_LABELS[result.executionStatus]}
                  </span>
                </span>

                <div className="flex items-center gap-2.5 text-[var(--ide-muted)]">
                  {result.durationMs !== null ? (
                    <span className="inline-flex items-center gap-1" title="Execution duration">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      <span>{result.durationMs} ms</span>
                    </span>
                  ) : null}

                  {typeof result.memoryKb === 'number' ? (
                    <span className="inline-flex items-center gap-1" title="Memory usage">
                      <Cpu className="h-3 w-3" aria-hidden="true" />
                      <span>{formatMemoryValue(result.memoryKb)}</span>
                    </span>
                  ) : null}
                </div>
              </div>

              {result.executionSource === 'mock-adapter' ? (
                <div className="rounded-md border border-[var(--ide-warn)]/35 bg-[var(--ide-warn-soft)] px-2.5 py-1.5 text-[11px] text-[var(--ide-warn)]">
                  Offline mock execution adapter — compiler engine URL is not configured.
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
                    sandbox="allow-scripts"
                    srcDoc={result.previewHtml}
                    className="h-52 w-full border-0"
                  />
                </div>
              ) : null}

              <pre className="cs-ide-scroll overflow-x-auto rounded-md border border-[var(--ide-border)] bg-[var(--ide-terminal-bg)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ide-terminal-text)]">
                {result.stdout ||
                  (result.compileOutput || result.stderr
                    ? 'See Errors tab for details.'
                    : '(No output)')}
              </pre>
            </div>
          )
        ) : null}

        {activeTab === 'input' ? (
          <div className="flex h-full flex-col gap-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="compiler-stdin"
                className="text-xs font-medium text-[var(--ide-muted)]"
              >
                Standard Input (stdin)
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
              placeholder="Enter program input lines here (e.g. 10 20)..."
              className="min-h-[180px] flex-1 resize-none rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] p-2.5 font-mono text-xs text-[var(--ide-text)] placeholder:text-[var(--ide-subtle)] focus:border-[var(--ide-accent-bright)] focus:outline-none"
            />
            <p className="text-[11px] text-[var(--ide-subtle)]">
              Passed to the compiler adapter when running the active program.
            </p>
          </div>
        ) : null}

        {activeTab === 'errors' ? (
          !result || (!result.stderr && !result.compileOutput && result.problems.length === 0) ? (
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
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2.5 py-1.5 text-[11px]">
                <span className="font-semibold text-[var(--ide-danger)]">
                  {EXECUTION_STATUS_LABELS[result.executionStatus]}
                </span>
                <div className="flex items-center gap-2 text-[var(--ide-muted)]">
                  {result.durationMs !== null ? <span>{result.durationMs} ms</span> : null}
                  {typeof result.memoryKb === 'number' ? (
                    <span>{formatMemoryValue(result.memoryKb)}</span>
                  ) : null}
                </div>
              </div>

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
      </div>
    </section>
  );
}
