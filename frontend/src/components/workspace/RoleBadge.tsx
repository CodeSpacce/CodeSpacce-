import { AlertTriangle, Eye, Laptop, Loader2, Lock, Pencil, ShieldCheck } from 'lucide-react';
import type { EffectiveProjectPermissions } from '../../utils/projectPermissions';

interface RoleBadgeProps {
  permissions: EffectiveProjectPermissions;
  compact?: boolean;
  className?: string;
}

function getToneClasses(permissions: EffectiveProjectPermissions): string {
  switch (permissions.indicator.tone) {
    case 'owner':
      return 'border-[var(--ide-accent-border,rgba(26,123,107,0.42))] bg-[var(--ide-accent-soft,rgba(26,123,107,0.11))] text-[var(--ide-accent-bright,#169873)]';
    case 'editor':
      return 'border-[var(--ide-ai-border,rgba(109,84,216,0.42))] bg-[var(--ide-ai-soft,rgba(109,84,216,0.12))] text-[var(--ide-ai,#6d54d8)]';
    case 'viewer':
      return 'border-[var(--ide-warn,#b7791f)]/45 bg-[var(--ide-warn-soft,rgba(183,121,31,0.12))] text-[var(--ide-warn,#b7791f)]';
    case 'restricted':
      return 'border-[var(--ide-danger,#c94a38)]/45 bg-[var(--ide-danger-soft,rgba(201,74,56,0.11))] text-[var(--ide-danger,#c94a38)]';
    case 'loading':
    case 'local':
    default:
      return 'border-[var(--ide-border-strong,rgba(15,23,42,0.18))] bg-[var(--ide-surface-2,#f7f9fb)] text-[var(--ide-muted,#5a6572)]';
  }
}

function RoleIcon({
  tone,
  className,
}: {
  tone: EffectiveProjectPermissions['indicator']['tone'];
  className: string;
}) {
  switch (tone) {
    case 'owner':
      return <ShieldCheck className={className} aria-hidden="true" />;
    case 'editor':
      return <Pencil className={className} aria-hidden="true" />;
    case 'viewer':
      return <Eye className={className} aria-hidden="true" />;
    case 'loading':
      return <Loader2 className={`${className} animate-spin`} aria-hidden="true" />;
    case 'restricted':
      return <Lock className={className} aria-hidden="true" />;
    case 'local':
    default:
      return <Laptop className={className} aria-hidden="true" />;
  }
}

export function RoleBadge({ permissions, compact = false, className = '' }: RoleBadgeProps) {
  const { indicator } = permissions;
  return (
    <span
      data-role-indicator={indicator.shortLabel}
      data-project-role={permissions.role ?? 'none'}
      data-resolution-status={permissions.resolutionStatus}
      data-read-only={permissions.isReadOnly ? 'true' : 'false'}
      title={indicator.tooltip}
      aria-label={`Project access: ${indicator.badgeText}`}
      className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${getToneClasses(
        permissions
      )} ${className}`}
    >
      <RoleIcon tone={indicator.tone} className="h-3 w-3 shrink-0" />
      <span>{compact ? indicator.shortLabel : indicator.badgeText}</span>
    </span>
  );
}

interface EditorPermissionBannerProps {
  permissions: EffectiveProjectPermissions;
  onRetryRole?: () => void;
}

export function EditorPermissionBanner({ permissions, onRetryRole }: EditorPermissionBannerProps) {
  const { indicator } = permissions;
  if (permissions.mode !== 'cloud' || !permissions.isReadOnly || !indicator.bannerTitle) {
    return null;
  }

  const isErrorOrRestricted = indicator.tone === 'restricted';

  return (
    <div
      role="status"
      aria-live="polite"
      data-permission-banner={permissions.resolutionStatus}
      className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs ${
        isErrorOrRestricted
          ? 'border-[var(--ide-danger)]/35 bg-[var(--ide-danger-soft)] text-[var(--ide-danger)]'
          : indicator.tone === 'viewer'
            ? 'border-[var(--ide-warn)]/35 bg-[var(--ide-warn-soft)] text-[var(--ide-warn)]'
            : 'border-[var(--ide-border)] bg-[var(--ide-surface-2)] text-[var(--ide-muted)]'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        {isErrorOrRestricted ? (
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <RoleIcon tone={indicator.tone} className="h-3.5 w-3.5 shrink-0" />
        )}
        <p className="min-w-0 truncate sm:whitespace-normal">
          <span className="font-semibold">{indicator.bannerTitle}:</span>{' '}
          <span className="opacity-95">{indicator.bannerDescription}</span>
        </p>
      </div>

      {permissions.canRetryRoleResolution && onRetryRole ? (
        <button
          type="button"
          onClick={onRetryRole}
          className="shrink-0 rounded border border-current/35 px-2 py-0.5 text-[11px] font-medium transition-colors hover:bg-black/10"
        >
          Retry Verification
        </button>
      ) : null}
    </div>
  );
}
