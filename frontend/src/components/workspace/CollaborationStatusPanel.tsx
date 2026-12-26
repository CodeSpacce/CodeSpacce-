import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Radio,
  RefreshCw,
  Users,
  WifiOff,
} from 'lucide-react';
import type { CollaborationStatusSnapshot } from '../../types/sharing';
import type { FileVersionConflictInfo } from '../../types/workspace';
import { Button, Modal } from '../ui';

interface FileConflictBannerProps {
  conflict: FileVersionConflictInfo | null;
  isReloading?: boolean;
  onReloadFromServer: (fileId: string) => void;
  onDismiss: (fileId: string) => void;
}

export function FileConflictBanner({
  conflict,
  isReloading = false,
  onReloadFromServer,
  onDismiss,
}: FileConflictBannerProps) {
  if (!conflict) return null;

  return (
    <div
      role="alert"
      data-conflict-file={conflict.fileId}
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--ide-danger)]/40 bg-[var(--ide-danger-soft)] px-3 py-1.5 text-xs text-[var(--ide-danger)]"
    >
      <div className="flex min-w-0 items-center gap-2">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <p className="min-w-0">
          <span className="font-semibold">Version conflict on {conflict.fileName}:</span>{' '}
          <span>{conflict.message}</span>
          {conflict.expectedVersion !== null || conflict.currentVersion !== null ? (
            <span className="ml-1 opacity-90">
              (Expected v{conflict.expectedVersion ?? '?'} vs Server v
              {conflict.currentVersion ?? '?'})
            </span>
          ) : null}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={isReloading}
          onClick={() => onReloadFromServer(conflict.fileId)}
          className="inline-flex items-center gap-1 rounded border border-current/40 px-2 py-0.5 text-[11px] font-medium transition-colors hover:bg-black/10 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3 w-3 ${isReloading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Reload Server Version</span>
        </button>
        <button
          type="button"
          onClick={() => onDismiss(conflict.fileId)}
          className="rounded px-1.5 py-0.5 text-[11px] font-medium opacity-85 hover:opacity-100"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

interface CollaborationStatusChipProps {
  status: CollaborationStatusSnapshot;
  onClick?: () => void;
}

export function CollaborationStatusChip({ status, onClick }: CollaborationStatusChipProps) {
  const toneClass =
    status.activeConflictCount > 0 || status.state === 'unauthorized' || status.state === 'restricted'
      ? 'border-[var(--ide-danger)]/45 bg-[var(--ide-danger-soft)] text-[var(--ide-danger)]'
      : status.state === 'connected'
        ? 'border-[var(--ide-accent-border)] bg-[var(--ide-accent-soft)] text-[var(--ide-accent-bright)]'
        : 'border-[var(--ide-border)] bg-[var(--ide-surface-2)] text-[var(--ide-muted)]';

  const Icon =
    status.state === 'restricted' || status.state === 'unauthorized'
      ? Lock
      : status.state === 'connected'
        ? Radio
        : WifiOff;

  return (
    <button
      type="button"
      onClick={onClick}
      data-collab-state={status.state}
      title={status.detailMessage}
      aria-label={`Collaboration status: ${status.statusLabel}`}
      className={`hidden items-center gap-1 rounded border px-1.5 py-0 text-[10px] font-medium leading-4 transition-colors hover:brightness-110 sm:inline-flex ${toneClass}`}
    >
      <Icon className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      <span>{status.statusLabel}</span>
    </button>
  );
}

interface CollaborationStatusModalProps {
  open: boolean;
  status: CollaborationStatusSnapshot;
  onClose: () => void;
}

export function CollaborationStatusModal({
  open,
  status,
  onClose,
}: CollaborationStatusModalProps) {
  const capabilityRows: Array<{ label: string; supported: boolean; detail: string }> = [
    {
      label: 'WebSocket Transport',
      supported: status.capabilities.websocketEndpointAvailable,
      detail: status.capabilities.websocketEndpointAvailable
        ? 'Connected'
        : 'Blocked — no WS endpoint in backend/app',
    },
    {
      label: 'Live Collaborator Presence',
      supported: status.capabilities.presenceSupported,
      detail: status.capabilities.presenceSupported
        ? 'Supported'
        : 'Blocked — no presence event stream',
    },
    {
      label: 'Real-time Code Sync (CRDT/OT)',
      supported: status.capabilities.codeSyncProtocolSupported,
      detail: status.capabilities.codeSyncProtocolSupported
        ? 'Supported'
        : 'Blocked — no Yjs/OT sync protocol',
    },
    {
      label: 'Shared Cursors & Selections',
      supported: status.capabilities.cursorSharingSupported,
      detail: status.capabilities.cursorSharingSupported
        ? 'Supported'
        : 'Blocked — no cursor broadcast events',
    },
    {
      label: 'Optimistic Version Guard (409)',
      supported: status.capabilities.optimisticConcurrencyContractDocumented,
      detail: 'Frontend sends expected_version & recovers 409 (awaiting backend mount)',
    },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Real-time Collaboration Status"
      description="Honest assessment of backend real-time capabilities, conflict protection, and session status."
      size="md"
      footer={
        <Button variant="primary" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4 text-left text-xs">
        <div
          role="status"
          data-collab-modal-state={status.state}
          className="rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3.5"
        >
          <div className="flex items-start gap-2.5">
            <Users className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold text-[var(--cs-navy)]">{status.statusLabel}</p>
              <p className="leading-relaxed text-[var(--cs-muted)]">{status.detailMessage}</p>
            </div>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3.5">
          <h3 className="font-semibold text-[var(--cs-navy)]">Capability Matrix</h3>
          <ul className="divide-y divide-[var(--cs-border)]">
            {capabilityRows.map((row) => (
              <li key={row.label} className="flex items-start justify-between gap-3 py-2">
                <span className="font-medium text-[var(--cs-navy)]">{row.label}</span>
                <span className="inline-flex items-center gap-1 text-right text-[11px] text-[var(--cs-muted)]">
                  {row.supported ? (
                    <CheckCircle2
                      className="h-3.5 w-3.5 shrink-0 text-[var(--cs-logo-emerald)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertTriangle
                      className="h-3.5 w-3.5 shrink-0 text-[var(--cs-coral-text)]"
                      aria-hidden="true"
                    />
                  )}
                  <span>{row.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        {status.missingBackendRequirements.length > 0 ? (
          <div className="space-y-1.5 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3.5">
            <h3 className="font-semibold text-[var(--cs-navy)]">
              Missing Backend Requirements
            </h3>
            <ul className="list-disc space-y-1 pl-4 text-[11px] text-[var(--cs-muted)]">
              {status.missingBackendRequirements.map((req) => (
                <li key={req}>{req}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
