import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  FileText,
  Info,
  Lightbulb,
  Terminal as TerminalIcon,
  Trash2,
} from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import type {
  BottomDockTab,
  ConsoleLogEntry,
  ProblemSeverity,
  WorkspaceProblem,
} from '../../types/workspace';

interface TerminalLine {
  id: string;
  kind: 'command' | 'output' | 'error';
  text: string;
}

interface TerminalPanelProps {
  activeTab: BottomDockTab;
  height: number;
  isCollapsed: boolean;
  isMobile?: boolean;
  monacoProblems: ReadonlyArray<WorkspaceProblem>;
  compilerProblems: ReadonlyArray<WorkspaceProblem>;
  consoleLogs: ReadonlyArray<ConsoleLogEntry>;
  terminalLines: ReadonlyArray<TerminalLine>;
  onSelectTab: (tab: BottomDockTab) => void;
  onSelectProblem: (problem: WorkspaceProblem) => void;
  onToggleCollapse: () => void;
  onClearActiveTab: () => void;
  onSubmitCommand: (command: string) => void;
}

export type { TerminalLine };

function ProblemSeverityIcon({ severity }: { severity: ProblemSeverity }) {
  if (severity === 'error') {
    return (
      <AlertCircle
        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ide-danger)]"
        aria-label="Error"
      />
    );
  }
  if (severity === 'warning') {
    return (
      <AlertTriangle
        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ide-warn)]"
        aria-label="Warning"
      />
    );
  }
  if (severity === 'info') {
    return <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#60a5fa]" aria-label="Information" />;
  }
  return <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#94a3b8]" aria-label="Hint" />;
}

interface ProblemListSectionProps {
  title: string;
  items: ReadonlyArray<WorkspaceProblem>;
  defaultSourceLabel?: string;
  onSelectProblem: (problem: WorkspaceProblem) => void;
}

function ProblemListSection({
  title,
  items,
  defaultSourceLabel,
  onSelectProblem,
}: ProblemListSectionProps) {
  if (items.length === 0) return null;

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wide text-[#94a3b8] uppercase">
        <span>
          {title} ({items.length})
        </span>
      </div>
      <ul className="space-y-1">
        {items.map((problem) => {
          const badge = problem.sourceLabel ?? defaultSourceLabel;
          return (
            <li key={problem.id}>
              <button
                type="button"
                onClick={() => onSelectProblem(problem)}
                className="flex w-full items-start justify-between gap-3 rounded border border-white/10 bg-white/5 px-2.5 py-1.5 text-left transition-colors hover:border-white/20 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <ProblemSeverityIcon severity={problem.severity} />
                  <div className="min-w-0 flex-1">
                    <span className="break-words text-[#e6edf3]">{problem.message}</span>
                    {badge ? (
                      <span className="ml-2 inline-block rounded bg-white/10 px-1 py-0.2 text-[10px] text-[#9fb0c4]">
                        {badge}
                        {problem.code ? `(${problem.code})` : ''}
                      </span>
                    ) : null}
                  </div>
                </div>
                <span className="shrink-0 text-[#8b97a6]">
                  {problem.fileName}:{problem.line}:{problem.column}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function TerminalPanel({
  activeTab,
  height,
  isCollapsed,
  isMobile = false,
  monacoProblems,
  compilerProblems,
  consoleLogs,
  terminalLines,
  onSelectTab,
  onSelectProblem,
  onToggleCollapse,
  onClearActiveTab,
  onSubmitCommand,
}: TerminalPanelProps) {
  const [commandInput, setCommandInput] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const totalProblems = monacoProblems.length + compilerProblems.length;
  const hasErrors =
    monacoProblems.some((p) => p.severity === 'error') ||
    compilerProblems.some((p) => p.severity === 'error');

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = commandInput.trim();
    if (!trimmed) return;
    onSubmitCommand(trimmed);
    setCommandInput('');
  };

  return (
    <section
      aria-label="Bottom terminal dock"
      style={
        isMobile
          ? undefined
          : { height: isCollapsed ? '38px' : `${height}px` }
      }
      className={`flex shrink-0 flex-col rounded-lg border border-[var(--ide-border)] bg-[var(--ide-surface)] ${
        isMobile ? 'h-full w-full' : 'w-full overflow-hidden'
      }`}
    >
      {/* Header Tabs + Actions */}
      <div className="flex h-[38px] shrink-0 items-center justify-between border-b border-[var(--ide-border)] px-2">
        <div role="tablist" aria-label="Bottom dock views" className="flex h-full items-center gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'terminal'}
            onClick={() => onSelectTab('terminal')}
            className={`relative flex h-full items-center gap-1.5 px-2.5 text-xs font-medium transition-colors ${
              activeTab === 'terminal'
                ? 'text-[var(--ide-text)]'
                : 'text-[var(--ide-muted)] hover:text-[var(--ide-text)]'
            }`}
          >
            <TerminalIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Terminal</span>
            {activeTab === 'terminal' ? (
              <span
                className="absolute inset-x-1 bottom-0 h-[2px] bg-[var(--ide-accent-bright)]"
                aria-hidden="true"
              />
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'problems'}
            onClick={() => onSelectTab('problems')}
            className={`relative flex h-full items-center gap-1.5 px-2.5 text-xs font-medium transition-colors ${
              activeTab === 'problems'
                ? 'text-[var(--ide-text)]'
                : 'text-[var(--ide-muted)] hover:text-[var(--ide-text)]'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Problems</span>
            {totalProblems > 0 ? (
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                  hasErrors
                    ? 'bg-[var(--ide-danger-soft)] text-[var(--ide-danger)]'
                    : 'bg-[var(--ide-warn-soft)] text-[var(--ide-warn)]'
                }`}
              >
                {totalProblems}
              </span>
            ) : null}
            {activeTab === 'problems' ? (
              <span
                className="absolute inset-x-1 bottom-0 h-[2px] bg-[var(--ide-accent-bright)]"
                aria-hidden="true"
              />
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'console'}
            onClick={() => onSelectTab('console')}
            className={`relative flex h-full items-center gap-1.5 px-2.5 text-xs font-medium transition-colors ${
              activeTab === 'console'
                ? 'text-[var(--ide-text)]'
                : 'text-[var(--ide-muted)] hover:text-[var(--ide-text)]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Console</span>
            {consoleLogs.length > 0 ? (
              <span className="rounded-full bg-[var(--ide-surface-hover)] px-1.5 text-[10px] text-[var(--ide-muted)]">
                {consoleLogs.length}
              </span>
            ) : null}
            {activeTab === 'console' ? (
              <span
                className="absolute inset-x-1 bottom-0 h-[2px] bg-[var(--ide-accent-bright)]"
                aria-hidden="true"
              />
            ) : null}
          </button>
        </div>

        <div className="flex items-center gap-1">
          {activeTab === 'terminal' ? (
            <span
              className="hidden rounded border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ide-subtle)] sm:inline-block"
              title="Simulated workspace CLI. Interactive OS PTY requires a backend WebSocket terminal service."
            >
              Local CLI (Simulated)
            </span>
          ) : null}
          <button
            type="button"
            onClick={onClearActiveTab}
            title={
              activeTab === 'problems'
                ? 'Clear compiler diagnostics'
                : `Clear ${activeTab}`
            }
            aria-label={
              activeTab === 'problems'
                ? 'Clear compiler diagnostics'
                : `Clear ${activeTab}`
            }
            className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {!isMobile ? (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={isCollapsed ? 'Expand terminal' : 'Collapse terminal'}
              aria-label={isCollapsed ? 'Expand terminal' : 'Collapse terminal'}
              aria-expanded={!isCollapsed}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              {isCollapsed ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          ) : null}
        </div>
      </div>

      {/* Body */}
      {!isCollapsed || isMobile ? (
        <div className="cs-ide-scroll flex-1 overflow-auto bg-[var(--ide-terminal-bg)] p-3 text-left font-mono text-xs text-[var(--ide-terminal-text)]">
          {activeTab === 'terminal' ? (
            <div
              onClick={() => inputRef.current?.focus()}
              className="flex min-h-full cursor-text flex-col justify-start gap-1"
            >
              {terminalLines.map((line) => (
                <div
                  key={line.id}
                  className={
                    line.kind === 'error'
                      ? 'whitespace-pre-wrap text-[var(--ide-danger)]'
                      : line.kind === 'command'
                        ? 'whitespace-pre-wrap text-[#dce4ee]'
                        : 'whitespace-pre-wrap text-[#9fb0c4]'
                  }
                >
                  {line.text}
                </div>
              ))}

              <form onSubmit={handleSubmit} className="flex items-center gap-2 pt-0.5">
                <span className="shrink-0 select-none">
                  <span className="font-semibold text-[var(--ide-accent-bright)]">CodeSpacce</span>{' '}
                  <span className="text-[#60a5fa]">~/workspace</span>{' '}
                  <span className="text-[#94a3b8]">&gt;</span>
                </span>
                <input
                  ref={inputRef}
                  type="text"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  aria-label="Terminal command input"
                  placeholder="Type 'help' for local commands..."
                  className="min-w-0 flex-1 bg-transparent font-mono text-xs text-[#e6edf3] placeholder:text-[#556374] focus:outline-none"
                />
              </form>
            </div>
          ) : null}

          {activeTab === 'problems' ? (
            totalProblems === 0 ? (
              <div className="flex h-full min-h-[72px] items-center justify-center text-[#8b97a6]">
                No problems detected in workspace.
              </div>
            ) : (
              <div className="space-y-3">
                <ProblemListSection
                  title="Editor Diagnostics"
                  items={monacoProblems}
                  onSelectProblem={onSelectProblem}
                />
                <ProblemListSection
                  title="Compiler Diagnostics"
                  items={compilerProblems}
                  defaultSourceLabel="Compiler"
                  onSelectProblem={onSelectProblem}
                />
              </div>
            )
          ) : null}

          {activeTab === 'console' ? (
            consoleLogs.length === 0 ? (
              <div className="flex h-full min-h-[72px] items-center justify-center text-[#8b97a6]">
                Console output is empty.
              </div>
            ) : (
              <ul className="space-y-1">
                {consoleLogs.map((log) => (
                  <li key={log.id} className="flex items-start gap-2">
                    <span className="shrink-0 text-[#64748b]">[{log.timestamp}]</span>
                    <span
                      className={`shrink-0 uppercase ${
                        log.level === 'error'
                          ? 'text-[var(--ide-danger)]'
                          : log.level === 'warn'
                            ? 'text-[var(--ide-warn)]'
                            : 'text-[var(--ide-accent-bright)]'
                      }`}
                    >
                      {log.source}
                    </span>
                    <span className="whitespace-pre-wrap text-[#dce4ee]">{log.message}</span>
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
