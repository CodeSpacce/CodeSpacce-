import {
  AlertCircle,
  Ban,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Share2,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import {
  canManageCollaborators,
  canManageShareLinks,
  copyShareValue,
  SHARE_LINK_MAX_EXPIRY_HOURS,
  SHARE_LINK_MIN_EXPIRY_HOURS,
  validateCollaboratorInviteInput,
  validateShareLinkInput,
} from '../../services/sharingService';
import type {
  CollaboratorActionFeedback,
  CollaboratorRole,
  CreatedShareLinkResult,
  CreateShareLinkInput,
  InviteCollaboratorInput,
  ProjectMemberSummary,
  ProjectSharingOverview,
  ShareLinkActionFeedback,
  ShareLinkSummary,
  ShareSectionError,
} from '../../types/sharing';
import type { EffectiveProjectPermissions } from '../../utils/projectPermissions';
import { Button, Input, Modal, Spinner } from '../ui';

export interface ShareProjectContentProps {
  projectName: string;
  isCloudProject: boolean;
  overview: ProjectSharingOverview | null;
  permissions?: EffectiveProjectPermissions;
  isLoading: boolean;
  isInvitingMember?: boolean;
  mutatingMemberUserId?: number | null;
  collaboratorFeedback?: CollaboratorActionFeedback | null;
  isCreatingShareLink?: boolean;
  revokingLinkId?: number | null;
  createdShareLink?: CreatedShareLinkResult | null;
  shareLinkFeedback?: ShareLinkActionFeedback | null;
  onRetry: () => void;
  onClearCollaboratorFeedback?: () => void;
  onInviteMember?: (input: InviteCollaboratorInput) => Promise<boolean>;
  onUpdateMemberRole?: (userId: number, role: CollaboratorRole) => Promise<boolean>;
  onRemoveMember?: (userId: number) => Promise<boolean>;
  onClearShareLinkFeedback?: () => void;
  onDismissCreatedShareLink?: () => void;
  onCreateShareLink?: (input: CreateShareLinkInput) => Promise<CreatedShareLinkResult | null>;
  onRevokeShareLink?: (linkId: number) => Promise<boolean>;
}

export interface ShareProjectModalProps extends ShareProjectContentProps {
  open: boolean;
  onClose: () => void;
}

function formatShareDate(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString();
}

function getShareLinkLifecycleText(link: ShareLinkSummary): string {
  if (link.revokedAt) return 'Revoked';
  if (link.singleUse && link.redeemedAt) return 'Used (single-use)';
  if (link.expiresAt) {
    const expiresMs = Date.parse(link.expiresAt);
    if (!Number.isNaN(expiresMs) && expiresMs <= Date.now()) {
      return 'Expired';
    }
    return `Expires ${formatShareDate(link.expiresAt)}`;
  }
  return link.singleUse ? 'Active (single-use)' : 'Active (no expiry)';
}

function getAvailabilityTone(overview: ProjectSharingOverview | null): string {
  if (!overview) {
    return 'border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-navy)]';
  }
  switch (overview.availability) {
    case 'available':
      return 'border-[var(--cs-emerald)]/35 bg-[var(--cs-emerald)]/10 text-[var(--cs-navy)]';
    case 'restricted':
    case 'local-only':
    case 'unconfigured':
    case 'unavailable':
      return 'border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-navy)]';
    case 'unauthorized':
    case 'error':
      return 'border-[var(--cs-coral)]/45 bg-[var(--cs-coral)]/10 text-[var(--cs-coral-text)]';
  }
}

function SectionErrorNotice({
  error,
  isLoading,
  onRetry,
}: {
  error: ShareSectionError;
  isLoading: boolean;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-xl border border-[var(--cs-coral)]/40 bg-[var(--cs-coral)]/10 px-3 py-2.5 text-xs text-[var(--cs-coral-text)] sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          {error.statusCode ? <p className="font-semibold">HTTP {error.statusCode}</p> : null}
          <p className="leading-relaxed">{error.message}</p>
        </div>
      </div>

      {error.canRetry ? (
        <Button
          variant="secondary"
          size="sm"
          disabled={isLoading}
          onClick={onRetry}
          leftIcon={<RefreshCw className="h-3 w-3" aria-hidden="true" />}
          className="shrink-0 self-start sm:self-center"
        >
          Retry
        </Button>
      ) : null}
    </div>
  );
}

function renderMemberTitle(member: ProjectMemberSummary): string {
  return member.userName?.trim() || member.userEmail?.trim() || `User #${member.userId}`;
}

export function ShareProjectContent({
  projectName,
  isCloudProject,
  overview,
  permissions,
  isLoading,
  isInvitingMember = false,
  mutatingMemberUserId = null,
  collaboratorFeedback = null,
  isCreatingShareLink = false,
  revokingLinkId = null,
  createdShareLink = null,
  shareLinkFeedback = null,
  onRetry,
  onClearCollaboratorFeedback,
  onInviteMember,
  onUpdateMemberRole,
  onRemoveMember,
  onClearShareLinkFeedback,
  onDismissCreatedShareLink,
  onCreateShareLink,
  onRevokeShareLink,
}: ShareProjectContentProps) {
  const effectiveName = overview?.projectName || projectName;
  const effectiveCloud = overview?.isCloudProject ?? isCloudProject;

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<CollaboratorRole>('viewer');
  const [inviteEmailError, setInviteEmailError] = useState<string | undefined>();
  const [confirmRemoveUserId, setConfirmRemoveUserId] = useState<number | null>(null);

  const [linkPermission, setLinkPermission] = useState<CollaboratorRole>('viewer');
  const [linkExpiryHours, setLinkExpiryHours] = useState('72');
  const [linkSingleUse, setLinkSingleUse] = useState(false);
  const [linkValidationError, setLinkValidationError] = useState<string | undefined>();
  const [confirmRevokeLinkId, setConfirmRevokeLinkId] = useState<number | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    setInviteEmail('');
    setInviteRole('viewer');
    setInviteEmailError(undefined);
    setConfirmRemoveUserId(null);
    setLinkPermission('viewer');
    setLinkExpiryHours('72');
    setLinkSingleUse(false);
    setLinkValidationError(undefined);
    setConfirmRevokeLinkId(null);
    setCopyFeedback(null);
  }, [overview?.projectId]);

  const isOwnerSession =
    canManageCollaborators(overview) &&
    (permissions ? permissions.canManageCollaborators : true);
  const showInviteForm = Boolean(isOwnerSession && onInviteMember);
  const showMemberControls = Boolean(isOwnerSession && onUpdateMemberRole && onRemoveMember);
  const isActionBusy = isInvitingMember || mutatingMemberUserId !== null;

  const canManageLinksSession = canManageShareLinks(overview, permissions);
  const showCreateLinkForm = Boolean(canManageLinksSession && onCreateShareLink);
  const showRevokeLinkControls = Boolean(canManageLinksSession && onRevokeShareLink);
  const isLinkActionBusy = isCreatingShareLink || revokingLinkId !== null;

  const handleCreateLinkSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!showCreateLinkForm || !onCreateShareLink || isLinkActionBusy) return;

    onClearShareLinkFeedback?.();
    setCopyFeedback(null);
    const trimmedExpiry = linkExpiryHours.trim();
    const parsedExpiry = trimmedExpiry === '' ? null : Number(trimmedExpiry);
    const validation = validateShareLinkInput({
      permission: linkPermission,
      expiresInHours: parsedExpiry,
      singleUse: linkSingleUse,
    });
    if (!validation.valid || !validation.permission) {
      setLinkValidationError(validation.error || 'Enter valid share link settings.');
      return;
    }

    setLinkValidationError(undefined);
    await onCreateShareLink({
      permission: validation.permission,
      expiresInHours: validation.expiresInHours ?? null,
      singleUse: validation.singleUse,
    });
  };

  const handleCopyCreatedValue = async (value: string, label: 'share link' | 'share token') => {
    const result = await copyShareValue(value, label);
    if (result.ok) {
      setCopyFeedback({
        type: 'success',
        message: label === 'share link' ? 'Share link copied to clipboard.' : 'One-time share token copied to clipboard.',
      });
    } else {
      setCopyFeedback({
        type: 'error',
        message: result.error || `Unable to copy ${label}.`,
      });
    }
  };

  const handleInviteSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!showInviteForm || !onInviteMember || isActionBusy) return;

    onClearCollaboratorFeedback?.();
    const validation = validateCollaboratorInviteInput({
      email: inviteEmail,
      role: inviteRole,
    });
    if (!validation.valid || !validation.role) {
      setInviteEmailError(validation.error || 'Enter a valid collaborator email address.');
      return;
    }

    setInviteEmailError(undefined);
    const succeeded = await onInviteMember({
      email: validation.email,
      role: validation.role,
    });
    if (succeeded) {
      setInviteEmail('');
      setInviteRole('viewer');
    }
  };

  return (
    <div className="max-h-[65dvh] space-y-4 overflow-y-auto pr-1 text-left">
      {/* Project Context Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-[var(--cs-navy)]">{effectiveName}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--cs-muted)]">
            {effectiveCloud ? (
              <>
                <Cloud
                  className="h-3.5 w-3.5 shrink-0 text-[var(--cs-logo-emerald)]"
                  aria-hidden="true"
                />
                <span>
                  Cloud project{overview?.projectId ? ` #${overview.projectId}` : ''}
                </span>
              </>
            ) : (
              <>
                <CloudOff
                  className="h-3.5 w-3.5 shrink-0 text-[var(--cs-muted)]"
                  aria-hidden="true"
                />
                <span>Local scratchpad (browser storage only)</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {permissions ? (
            <span
              data-share-role-badge={permissions.indicator.shortLabel}
              className="inline-flex items-center rounded-full border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--cs-navy)]"
            >
              Role: {permissions.indicator.badgeText}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1 rounded-full border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--cs-muted)]">
            <Share2 className="h-3 w-3" aria-hidden="true" />
            <span>{effectiveCloud ? 'Cloud Workspace' : 'Local Only'}</span>
          </span>
        </div>
      </div>

      {/* Loading State */}
      {isLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] px-4 py-8 text-center"
        >
          <Spinner size="md" label="Loading project sharing status" />
          <p className="text-xs text-[var(--cs-muted)]">
            Checking permissions and loading sharing details...
          </p>
        </div>
      ) : (
        <>
          {/* Current Sharing Availability / Status */}
          {overview ? (
            <div
              role={
                overview.availability === 'error' || overview.availability === 'unauthorized'
                  ? 'alert'
                  : 'status'
              }
              className={`rounded-xl border px-3.5 py-3 text-xs ${getAvailabilityTone(overview)}`}
            >
              <div className="flex items-start gap-2.5">
                {overview.availability === 'error' || overview.availability === 'unauthorized' ? (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : overview.availability === 'restricted' ||
                  overview.availability === 'local-only' ? (
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cs-muted)]" aria-hidden="true" />
                ) : (
                  <Share2
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cs-logo-emerald)]"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold">{overview.statusTitle}</p>
                  <p className="leading-relaxed opacity-90">{overview.statusMessage}</p>
                </div>
              </div>
            </div>
          ) : null}

          {/* Collaborators Section */}
          <section
            aria-label="Collaborators"
            className="space-y-3 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--cs-navy)]">
                <Users className="h-3.5 w-3.5 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
                <span>Collaborators</span>
              </h3>
              {overview?.members.status === 'ready' ? (
                <span className="text-[11px] text-[var(--cs-muted)]">
                  {overview.members.items.length}{' '}
                  {overview.members.items.length === 1 ? 'member' : 'members'}
                </span>
              ) : null}
            </div>

            {showInviteForm ? (
              <form
                onSubmit={(event) => void handleInviteSubmit(event)}
                noValidate
                aria-label="Invite collaborator"
                className="space-y-2.5 rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] p-3"
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_128px_auto] sm:items-start">
                  <Input
                    label="Collaborator email"
                    type="email"
                    value={inviteEmail}
                    onChange={(event) => {
                      setInviteEmail(event.target.value);
                      if (inviteEmailError) setInviteEmailError(undefined);
                      if (collaboratorFeedback) onClearCollaboratorFeedback?.();
                    }}
                    placeholder="teammate@example.com"
                    error={inviteEmailError}
                    heightClass="h-10"
                    disabled={isActionBusy}
                    autoComplete="email"
                  />

                  <div className="text-left">
                    <label
                      htmlFor="invite-collaborator-role"
                      className="mb-1.5 block px-0.5 text-xs font-medium text-[var(--cs-muted)]"
                    >
                      Role
                    </label>
                    <select
                      id="invite-collaborator-role"
                      aria-label="Collaborator role"
                      value={inviteRole}
                      disabled={isActionBusy}
                      onChange={(event) =>
                        setInviteRole(event.target.value === 'editor' ? 'editor' : 'viewer')
                      }
                      className="h-10 w-full rounded-[14px] border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3 text-xs font-medium text-[var(--cs-navy)] focus:border-[var(--cs-emerald)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <option value="viewer">Viewer</option>
                      <option value="editor">Editor</option>
                    </select>
                  </div>

                  <div className="sm:pt-[22px]">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={isInvitingMember}
                      loadingText="Inviting..."
                      disabled={isActionBusy}
                      leftIcon={<UserPlus className="h-3.5 w-3.5" aria-hidden="true" />}
                      className="h-10 w-full sm:w-auto"
                    >
                      Invite
                    </Button>
                  </div>
                </div>
              </form>
            ) : null}

            {collaboratorFeedback ? (
              <div
                role={collaboratorFeedback.type === 'error' ? 'alert' : 'status'}
                className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                  collaboratorFeedback.type === 'success'
                    ? 'border-[var(--cs-emerald)]/35 bg-[var(--cs-emerald)]/10 text-[var(--cs-navy)]'
                    : 'border-[var(--cs-coral)]/40 bg-[var(--cs-coral)]/10 text-[var(--cs-coral-text)]'
                }`}
              >
                {collaboratorFeedback.type === 'success' ? (
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--cs-logo-emerald)]"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  {collaboratorFeedback.error?.statusCode ? (
                    <p className="font-semibold">HTTP {collaboratorFeedback.error.statusCode}</p>
                  ) : null}
                  <p className="leading-relaxed">{collaboratorFeedback.message}</p>
                </div>
              </div>
            ) : null}

            {!overview || overview.availability === 'local-only' ? (
              <p className="text-xs text-[var(--cs-muted)]">
                Collaborators are unavailable for local scratchpad projects. Save or open a cloud
                project to manage sharing.
              </p>
            ) : overview.availability === 'unconfigured' ? (
              <p className="text-xs text-[var(--cs-muted)]">
                Connect `VITE_API_BASE_URL` to load collaborator information from the backend.
              </p>
            ) : overview.members.error ? (
              <SectionErrorNotice
                error={overview.members.error}
                isLoading={isLoading}
                onRetry={onRetry}
              />
            ) : overview.members.status === 'ready' && overview.members.items.length === 0 ? (
              <p className="text-xs text-[var(--cs-muted)]">
                No collaborators have been added to this project yet.
              </p>
            ) : overview.members.status === 'ready' ? (
              <ul className="divide-y divide-[var(--cs-border)] rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface-solid)]">
                {overview.members.items.map((member) => {
                  const displayTitle = renderMemberTitle(member);
                  const isRowMutating = mutatingMemberUserId === member.userId;
                  const isConfirmingRemove = confirmRemoveUserId === member.userId;
                  const normalizedRole: CollaboratorRole =
                    member.role === 'editor' ? 'editor' : 'viewer';

                  return (
                    <li key={member.id} className="space-y-2 px-3 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[var(--cs-navy)]">
                            {displayTitle}
                          </p>
                          {member.userEmail && member.userName ? (
                            <p className="truncate text-[11px] text-[var(--cs-muted)]">
                              {member.userEmail}
                            </p>
                          ) : null}
                        </div>

                        {showMemberControls ? (
                          <div className="flex shrink-0 items-center gap-2">
                            <select
                              aria-label={`Role for ${displayTitle}`}
                              value={normalizedRole}
                              disabled={isActionBusy}
                              onChange={(event) => {
                                const nextRole: CollaboratorRole =
                                  event.target.value === 'editor' ? 'editor' : 'viewer';
                                if (nextRole === normalizedRole || !onUpdateMemberRole) return;
                                setConfirmRemoveUserId(null);
                                void onUpdateMemberRole(member.userId, nextRole);
                              }}
                              className="h-8 rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface)] px-2 text-[11px] font-medium text-[var(--cs-navy)] focus:border-[var(--cs-emerald)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <option value="viewer">Viewer</option>
                              <option value="editor">Editor</option>
                            </select>

                            {isConfirmingRemove ? null : (
                              <button
                                type="button"
                                disabled={isActionBusy}
                                onClick={() => {
                                  onClearCollaboratorFeedback?.();
                                  setConfirmRemoveUserId(member.userId);
                                }}
                                aria-label={`Remove ${displayTitle}`}
                                title={`Remove ${displayTitle}`}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface)] px-2 text-[11px] font-medium text-[var(--cs-coral-text)] transition-colors hover:border-[var(--cs-coral)]/50 hover:bg-[var(--cs-coral)]/10 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                                <span>Remove</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="shrink-0 text-[11px] text-[var(--cs-muted)]">
                            Access: {member.role}
                          </span>
                        )}
                      </div>

                      {showMemberControls && isConfirmingRemove ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--cs-coral)]/35 bg-[var(--cs-coral)]/10 px-2.5 py-2 text-[11px] text-[var(--cs-coral-text)]">
                          <span>Remove {displayTitle} from this project?</span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={isRowMutating}
                              onClick={() => setConfirmRemoveUserId(null)}
                            >
                              Cancel
                            </Button>
                            <Button
                              variant="danger"
                              size="sm"
                              loading={isRowMutating}
                              loadingText="Removing..."
                              disabled={isActionBusy}
                              onClick={() => {
                                if (!onRemoveMember) return;
                                void onRemoveMember(member.userId).then((removed) => {
                                  if (removed) {
                                    setConfirmRemoveUserId(null);
                                  }
                                });
                              }}
                            >
                              Confirm Remove
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-[var(--cs-muted)]">
                Collaborator data has not been loaded.
              </p>
            )}

            {!isOwnerSession && overview?.members.status === 'ready' ? (
              <p className="text-[11px] text-[var(--cs-muted)]">
                Only the confirmed project owner can invite or modify collaborators.
              </p>
            ) : null}
          </section>

          {/* Share Links Section */}
          <section
            aria-label="Share links"
            className="space-y-3 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--cs-navy)]">
                <Link2 className="h-3.5 w-3.5 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
                <span>Share Links</span>
              </h3>
              {overview?.shareLinks.status === 'ready' ? (
                <span className="text-[11px] text-[var(--cs-muted)]">
                  {overview.shareLinks.items.length}{' '}
                  {overview.shareLinks.items.length === 1 ? 'link' : 'links'}
                </span>
              ) : null}
            </div>

            {showCreateLinkForm ? (
              <form
                onSubmit={(event) => void handleCreateLinkSubmit(event)}
                noValidate
                aria-label="Generate share link"
                className="space-y-2.5 rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] p-3"
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="share-link-permission"
                      className="mb-1 block text-[11px] font-medium text-[var(--cs-muted)]"
                    >
                      Access Level
                    </label>
                    <select
                      id="share-link-permission"
                      aria-label="Share link access level"
                      value={linkPermission}
                      disabled={isLinkActionBusy}
                      onChange={(event) =>
                        setLinkPermission(event.target.value === 'editor' ? 'editor' : 'viewer')
                      }
                      className="h-9 w-full rounded-[10px] border border-[var(--cs-border)] bg-[var(--cs-surface)] px-2.5 text-xs font-medium text-[var(--cs-navy)] focus:border-[var(--cs-logo-emerald)] focus:outline-none disabled:opacity-55"
                    >
                      <option value="viewer">Viewer</option>
                      <option value="editor">Editor</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="share-link-expiry"
                      className="mb-1 block text-[11px] font-medium text-[var(--cs-muted)]"
                    >
                      Expiry (hours, {SHARE_LINK_MIN_EXPIRY_HOURS}–{SHARE_LINK_MAX_EXPIRY_HOURS})
                    </label>
                    <input
                      id="share-link-expiry"
                      type="number"
                      min={SHARE_LINK_MIN_EXPIRY_HOURS}
                      max={SHARE_LINK_MAX_EXPIRY_HOURS}
                      step={1}
                      value={linkExpiryHours}
                      disabled={isLinkActionBusy}
                      placeholder="No expiry"
                      onChange={(event) => {
                        setLinkExpiryHours(event.target.value);
                        if (linkValidationError) setLinkValidationError(undefined);
                      }}
                      className="h-9 w-full rounded-[10px] border border-[var(--cs-border)] bg-[var(--cs-surface)] px-2.5 text-xs font-medium text-[var(--cs-navy)] placeholder:text-[var(--cs-placeholder)] focus:border-[var(--cs-logo-emerald)] focus:outline-none disabled:opacity-55"
                    />
                  </div>
                </div>

                {linkValidationError ? (
                  <p role="alert" className="text-[11px] font-medium text-[var(--cs-coral-text)]">
                    {linkValidationError}
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--cs-muted)]">
                    <input
                      type="checkbox"
                      checked={linkSingleUse}
                      disabled={isLinkActionBusy}
                      onChange={(event) => setLinkSingleUse(event.target.checked)}
                      className="h-3.5 w-3.5 rounded border-[var(--cs-border)] accent-[var(--cs-emerald)]"
                    />
                    <span>Single-use link</span>
                  </label>

                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={isCreatingShareLink}
                    loadingText="Generating..."
                    disabled={isLinkActionBusy}
                    leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Generate Link
                  </Button>
                </div>
              </form>
            ) : null}

            {shareLinkFeedback ? (
              <div
                role={shareLinkFeedback.type === 'error' ? 'alert' : 'status'}
                aria-live="polite"
                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                  shareLinkFeedback.type === 'error'
                    ? 'border-[var(--cs-coral)]/45 bg-[var(--cs-coral)]/10 text-[var(--cs-coral-text)]'
                    : 'border-[var(--cs-emerald)]/35 bg-[var(--cs-emerald)]/10 text-[var(--cs-navy)]'
                }`}
              >
                {shareLinkFeedback.type === 'error' ? (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--cs-logo-emerald)]"
                    aria-hidden="true"
                  />
                )}
                <span className="min-w-0 flex-1">{shareLinkFeedback.message}</span>
              </div>
            ) : null}

            {createdShareLink && (createdShareLink.shareUrl || createdShareLink.shareToken) ? (
              <div
                role="status"
                aria-live="polite"
                data-created-share-link="true"
                className="space-y-2 rounded-lg border border-[var(--cs-emerald)]/40 bg-[var(--cs-emerald)]/10 p-3 text-xs text-[var(--cs-navy)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">
                    {createdShareLink.shareUrl
                      ? 'Share link generated (shown once)'
                      : 'One-time share token generated'}
                  </p>
                  {onDismissCreatedShareLink ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCopyFeedback(null);
                        onDismissCreatedShareLink();
                      }}
                      className="text-[11px] font-medium text-[var(--cs-muted)] hover:text-[var(--cs-navy)]"
                    >
                      Dismiss
                    </button>
                  ) : null}
                </div>

                {!createdShareLink.shareUrl && createdShareLink.shareToken ? (
                  <p className="text-[11px] text-[var(--cs-muted)]">
                    No shareable URL was returned by the backend. Copy this one-time token now to
                    redeem via <code>POST /share-links/redeem</code> — it cannot be retrieved again.
                  </p>
                ) : (
                  <p className="text-[11px] text-[var(--cs-muted)]">
                    Copy this link now; secret tokens are not shown again after closing.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    aria-label={
                      createdShareLink.shareUrl ? 'Generated share link URL' : 'One-time share token'
                    }
                    value={createdShareLink.shareUrl ?? createdShareLink.shareToken ?? ''}
                    className="h-8 min-w-0 flex-1 rounded-md border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] px-2 font-mono text-[11px] text-[var(--cs-navy)] focus:outline-none"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    leftIcon={
                      copyFeedback?.type === 'success' ? (
                        <Check className="h-3.5 w-3.5 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )
                    }
                    onClick={() => {
                      const targetValue = createdShareLink.shareUrl ?? createdShareLink.shareToken;
                      if (!targetValue) return;
                      void handleCopyCreatedValue(
                        targetValue,
                        createdShareLink.shareUrl ? 'share link' : 'share token'
                      );
                    }}
                  >
                    {createdShareLink.shareUrl ? 'Copy Link' : 'Copy Token'}
                  </Button>
                </div>

                {copyFeedback ? (
                  <p
                    role={copyFeedback.type === 'error' ? 'alert' : 'status'}
                    className={`text-[11px] font-medium ${
                      copyFeedback.type === 'error'
                        ? 'text-[var(--cs-coral-text)]'
                        : 'text-[var(--cs-logo-emerald)]'
                    }`}
                  >
                    {copyFeedback.message}
                  </p>
                ) : null}
              </div>
            ) : null}

            {!overview || overview.availability === 'local-only' ? (
              <p className="text-xs text-[var(--cs-muted)]">
                Share links are unavailable for local scratchpad projects.
              </p>
            ) : overview.availability === 'unconfigured' ? (
              <p className="text-xs text-[var(--cs-muted)]">
                Connect `VITE_API_BASE_URL` to inspect project share links.
              </p>
            ) : overview.shareLinks.status === 'role-restricted' ? (
              <div className="flex items-start gap-2 rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] px-3 py-2 text-xs text-[var(--cs-muted)]">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {overview.shareLinks.note ||
                    'Share links can only be viewed or managed by the project owner.'}
                </span>
              </div>
            ) : overview.shareLinks.error ? (
              <SectionErrorNotice
                error={overview.shareLinks.error}
                isLoading={isLoading}
                onRetry={onRetry}
              />
            ) : overview.shareLinks.status === 'ready' && overview.shareLinks.items.length === 0 ? (
              <p className="text-xs text-[var(--cs-muted)]">
                No share links have been created for this project yet.
              </p>
            ) : overview.shareLinks.status === 'ready' ? (
              <ul className="divide-y divide-[var(--cs-border)] rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface-solid)]">
                {overview.shareLinks.items.map((link) => {
                  const isRevoked = Boolean(link.revokedAt);
                  const isConfirmingRevoke = confirmRevokeLinkId === link.id;
                  const isThisRevoking = revokingLinkId === link.id;

                  return (
                    <li key={link.id} className="space-y-2 px-3 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-medium text-[var(--cs-navy)]">
                              Share link #{link.id} ({link.permission})
                            </p>
                            {link.singleUse ? (
                              <span className="rounded border border-[var(--cs-border)] bg-[var(--cs-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--cs-muted)]">
                                Single-use
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-[11px] text-[var(--cs-muted)]">
                            Created {formatShareDate(link.createdAt)} · {getShareLinkLifecycleText(link)}
                          </p>
                        </div>

                        {showRevokeLinkControls && !isRevoked ? (
                          <button
                            type="button"
                            disabled={isLinkActionBusy}
                            aria-label={`Revoke share link #${link.id}`}
                            onClick={() => setConfirmRevokeLinkId(link.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--cs-border)] bg-[var(--cs-surface)] px-2 text-[11px] font-medium text-[var(--cs-muted)] transition-colors hover:border-[var(--cs-coral)]/50 hover:bg-[var(--cs-coral)]/10 hover:text-[var(--cs-coral-text)] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Ban className="h-3 w-3" aria-hidden="true" />
                            <span>Revoke</span>
                          </button>
                        ) : (
                          <span className="shrink-0 text-[11px] text-[var(--cs-muted)]">
                            {isRevoked ? 'Revoked' : getShareLinkLifecycleText(link)}
                          </span>
                        )}
                      </div>

                      {showRevokeLinkControls && !isRevoked && isConfirmingRevoke ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--cs-coral)]/35 bg-[var(--cs-coral)]/10 px-2.5 py-2 text-[11px] text-[var(--cs-coral-text)]">
                          <span>Revoke share link #{link.id}? This cannot be undone.</span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={isThisRevoking}
                              onClick={() => setConfirmRevokeLinkId(null)}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              loading={isThisRevoking}
                              loadingText="Revoking..."
                              disabled={isLinkActionBusy && !isThisRevoking}
                              onClick={() => {
                                if (!onRevokeShareLink) return;
                                void onRevokeShareLink(link.id).then((revoked) => {
                                  if (revoked) setConfirmRevokeLinkId(null);
                                });
                              }}
                            >
                              Confirm Revoke
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-[var(--cs-muted)]">
                Share link metadata has not been loaded.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function ShareProjectModal({
  open,
  projectName,
  isCloudProject,
  overview,
  permissions,
  isLoading,
  isInvitingMember = false,
  mutatingMemberUserId = null,
  collaboratorFeedback = null,
  isCreatingShareLink = false,
  revokingLinkId = null,
  createdShareLink = null,
  shareLinkFeedback = null,
  onRetry,
  onClearCollaboratorFeedback,
  onInviteMember,
  onUpdateMemberRole,
  onRemoveMember,
  onClearShareLinkFeedback,
  onDismissCreatedShareLink,
  onCreateShareLink,
  onRevokeShareLink,
  onClose,
}: ShareProjectModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Share Project"
      description="Inspect sharing availability, invite or manage collaborators, and review share-link access."
      size="md"
      footer={
        <>
          {overview?.canRetry ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={isLoading}
              onClick={onRetry}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Retry
            </Button>
          ) : null}
          <Button variant="primary" size="sm" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <ShareProjectContent
        projectName={projectName}
        isCloudProject={isCloudProject}
        overview={overview}
        permissions={permissions}
        isLoading={isLoading}
        isInvitingMember={isInvitingMember}
        mutatingMemberUserId={mutatingMemberUserId}
        collaboratorFeedback={collaboratorFeedback}
        isCreatingShareLink={isCreatingShareLink}
        revokingLinkId={revokingLinkId}
        createdShareLink={createdShareLink}
        shareLinkFeedback={shareLinkFeedback}
        onRetry={onRetry}
        onClearCollaboratorFeedback={onClearCollaboratorFeedback}
        onInviteMember={onInviteMember}
        onUpdateMemberRole={onUpdateMemberRole}
        onRemoveMember={onRemoveMember}
        onClearShareLinkFeedback={onClearShareLinkFeedback}
        onDismissCreatedShareLink={onDismissCreatedShareLink}
        onCreateShareLink={onCreateShareLink}
        onRevokeShareLink={onRevokeShareLink}
      />
    </Modal>
  );
}
