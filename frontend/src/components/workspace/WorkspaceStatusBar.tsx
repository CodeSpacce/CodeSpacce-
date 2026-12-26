import { Cloud, CloudOff, FileCode2 } from 'lucide-react';
import type { CollaborationStatusSnapshot } from '../../types/sharing';
import type {
  CloudSyncInfo,
  CompilerRunResult,
  EditorSettings,
  WorkspaceFile,
} from '../../types/workspace';
import { formatMemoryValue, getMemoryTooltip } from '../../utils/executionMetrics';
import { getLanguageById } from '../../utils/languages';
import type { EffectiveProjectPermissions } from '../../utils/projectPermissions';
import { CollaborationStatusChip } from './CollaborationStatusPanel';
import { RoleBadge } from './RoleBadge';

interface WorkspaceStatusBarProps {
  activeFile: WorkspaceFile | null;
  cursorLine: number;
  cursorColumn: number;
  isRunning: boolean;
  executionResult?: CompilerRunResult | null;
  cloudSync: CloudSyncInfo;
  editorSettings: EditorSettings;
  permissions?: EffectiveProjectPermissions;
  collaborationStatus?: CollaborationStatusSnapshot;
  onRetrySync?: () => void;
  onOpenCollaborationStatus?: () => void;
}

export default function WorkspaceStatusBar({
  activeFile,
  cursorLine,
  cursorColumn,
  isRunning,
  executionResult = null,
  cloudSync,
  editorSettings,
  permissions,
  collaborationStatus,
  onRetrySync,
  onOpenCollaborationStatus,
}: WorkspaceStatusBarProps) {
  const language = activeFile ? getLanguageById(activeFile.languageId) : null;

  const statusText = isRunning ? 'Running...' : cloudSync.statusBarLabel;
  const allowRetrySyncButton =
    cloudSync.canRetry &&
    Boolean(onRetrySync) &&
    (cloudSync.state === 'cloud-error' ||
      cloudSync.state === 'cloud-offline' ||
      !permissions ||
      permissions.canSaveFiles);

  const statusColor = isRunning
    ? 'bg-[var(--ide-warn)] animate-pulse'
    : cloudSync.state === 'cloud-error' || cloudSync.state === 'local-error'
      ? 'bg-[var(--ide-danger)]'
      : cloudSync.state === 'cloud-syncing' || cloudSync.state === 'local-saving'
        ? 'bg-[var(--ide-warn)] animate-pulse'
        : cloudSync.state === 'cloud-synced'
          ? 'bg-[var(--ide-accent-bright)]'
          : cloudSync.state === 'local-only'
            ? 'bg-[var(--ide-subtle)]'
            : 'bg-[var(--ide-warn)]';

  return (
    <footer
      aria-label="Workspace status bar"
      className="flex h-6 shrink-0 items-center justify-between gap-3 border-t border-[var(--ide-border)] bg-[var(--ide-surface)] px-3 text-[11px] text-[var(--ide-muted)] select-none"
    >
      <div className="flex min-w-0 items-center gap-2">
        <div
          className="flex min-w-0 items-center gap-2"
          role="status"
          title={cloudSync.tooltip}
          data-sync-mode={cloudSync.mode}
          data-sync-state={cloudSync.state}
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${statusColor}`} aria-hidden="true" />
          <span className="truncate font-medium text-[var(--ide-text)]">{statusText}</span>
          {!isRunning && allowRetrySyncButton ? (
            <button
              type="button"
              onClick={onRetrySync}
              className="hidden rounded border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1.5 text-[10px] font-medium text-[var(--ide-text)] transition-colors hover:bg-[var(--ide-surface-hover)] sm:inline-flex"
            >
              {cloudSync.state === 'cloud-error' || cloudSync.state === 'cloud-offline'
                ? 'Retry'
                : 'Sync'}
            </button>
          ) : null}
        </div>
        {permissions ? <RoleBadge permissions={permissions} compact className="py-0 leading-4" /> : null}
        {collaborationStatus ? (
          <CollaborationStatusChip
            status={collaborationStatus}
            onClick={onOpenCollaborationStatus}
          />
        ) : null}
        {isRunning ? (
          <span
            data-testid="statusbar-execution-memory"
            className="hidden items-center gap-1 rounded border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1.5 text-[10px] text-[var(--ide-warn)] md:inline-flex"
            title="Executing code and awaiting memory telemetry"
          >
            Mem: Measuring...
          </span>
        ) : executionResult ? (
          (() => {
            const effectiveKb = executionResult.memoryKb ?? executionResult.peakMemoryKb ?? null;
            const formatted = formatMemoryValue(effectiveKb);
            const title = getMemoryTooltip(
              executionResult.memoryKb,
              executionResult.executionSource,
              executionResult.peakMemoryKb
            );
            return (
              <span
                data-testid="statusbar-execution-memory"
                title={title}
                className={`hidden items-center gap-1 rounded border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1.5 text-[10px] md:inline-flex ${
                  formatted === 'N/A'
                    ? 'text-[var(--ide-subtle)]'
                    : 'text-[var(--ide-accent-bright)]'
                }`}
              >
                {typeof executionResult.memoryKb === 'number' &&
                executionResult.executionSource === 'compiler-api'
                  ? `Peak Mem: ${formatted}`
                  : `Mem: ${formatted}`}
              </span>
            );
          })()
        ) : null}
      </div>

      {activeFile && language ? (
        <div className="flex items-center gap-3 overflow-hidden">
          <span
            className="hidden items-center gap-1 sm:inline-flex"
            title={cloudSync.tooltip}
          >
            {cloudSync.mode === 'cloud' &&
            cloudSync.state !== 'cloud-error' &&
            cloudSync.state !== 'cloud-offline' &&
            cloudSync.state !== 'cloud-local-buffer' ? (
              <Cloud
                className={`h-3 w-3 ${
                  cloudSync.state === 'cloud-synced'
                    ? 'text-[var(--ide-accent-bright)]'
                    : 'text-[var(--ide-warn)]'
                }`}
                aria-hidden="true"
              />
            ) : (
              <CloudOff
                className={`h-3 w-3 ${
                  cloudSync.state === 'cloud-error' || cloudSync.state === 'local-error'
                    ? 'text-[var(--ide-danger)]'
                    : 'text-[var(--ide-subtle)]'
                }`}
                aria-hidden="true"
              />
            )}
            <span>{cloudSync.storageLabel}</span>
          </span>

          <span className="hidden text-[var(--ide-border-strong)] md:inline">|</span>
          <span className="hidden truncate md:inline">{activeFile.compilerVersion}</span>

          <span className="hidden text-[var(--ide-border-strong)] sm:inline">|</span>
          <span className="inline-flex items-center gap-1">
            <FileCode2 className="h-3 w-3" aria-hidden="true" />
            <span className="max-w-[110px] truncate">{activeFile.name}</span>
          </span>

          <span className="text-[var(--ide-border-strong)]">|</span>
          <span>
            Ln {cursorLine}, Col {cursorColumn}
          </span>

          <span className="hidden text-[var(--ide-border-strong)] lg:inline">|</span>
          <span className="hidden lg:inline">Spaces: {editorSettings.tabSize}</span>

          <span className="hidden text-[var(--ide-border-strong)] lg:inline">|</span>
          <span className="hidden lg:inline">UTF-8</span>

          <span className="hidden text-[var(--ide-border-strong)] lg:inline">|</span>
          <span className="hidden lg:inline">{editorSettings.eol}</span>

          <span className="hidden text-[var(--ide-border-strong)] sm:inline">|</span>
          <span className="hidden font-medium text-[var(--ide-text)] sm:inline">
            {language.name}
          </span>
        </div>
      ) : (
        <span>No active file</span>
      )}
    </footer>
  );
}
