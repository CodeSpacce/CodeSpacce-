import {
  AlertCircle,
  ArrowUpRight,
  Clock,
  CloudOff,
  FileCode2,
  RefreshCw,
  ShieldAlert,
  User,
  Users,
} from 'lucide-react';
import { formatRelativeTime } from '../../services/dashboardService';
import type { ProjectViewMode } from '../../types/dashboard';
import type { SharedProjectsState, SharedProjectSummary } from '../../types/sharing';
import { getLanguageById } from '../../utils/languages';
import { deriveProjectPermissions } from '../../utils/projectPermissions';
import { Button, Card, EmptyState, Spinner } from '../ui';
import LanguageIcon from '../workspace/LanguageIcon';
import { RoleBadge } from '../workspace/RoleBadge';

export interface SharedWithMeSectionProps {
  id?: string;
  state: SharedProjectsState;
  viewMode: ProjectViewMode;
  onOpenProject: (project: SharedProjectSummary) => void;
  onRetry: () => void;
}

function getOwnerAttribution(project: SharedProjectSummary): string | null {
  if (project.ownerName && project.ownerEmail) {
    return `${project.ownerName} (${project.ownerEmail})`;
  }
  return project.ownerName ?? project.ownerEmail ?? null;
}

function getSharedRolePermissions(project: SharedProjectSummary) {
  return deriveProjectPermissions({
    projectId: project.id,
    projectSource: 'backend',
    resolutionStatus: project.role ? 'resolved' : 'unavailable',
    role: project.role,
    resolvedOwnerId: project.ownerId ?? null,
    statusMessage: project.role
      ? null
      : 'Project role could not be confirmed from the shared projects listing; Workspace will lock editing until verified.',
  });
}

function SharedProjectCard({
  project,
  onOpen,
}: {
  project: SharedProjectSummary;
  onOpen: (project: SharedProjectSummary) => void;
}) {
  const language = getLanguageById(project.languageId);
  const ownerLabel = getOwnerAttribution(project);
  const permissions = getSharedRolePermissions(project);

  return (
    <Card
      padding="sm"
      hoverable
      className="flex h-full flex-col justify-between gap-4 rounded-[18px] p-4 sm:p-5"
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface-solid)]">
              <LanguageIcon languageId={project.languageId} className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h3 className="truncate text-[15px] font-semibold text-[var(--cs-navy)]">
                {project.name}
              </h3>
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--cs-logo-emerald)]">
                <span>{language.name}</span>
                <span aria-hidden="true" className="text-[var(--cs-border-hover)]">
                  •
                </span>
                <span className="text-[var(--cs-muted)]">{language.extension}</span>
              </span>
            </div>
          </div>

          <RoleBadge permissions={permissions} compact />
        </div>

        <p className="line-clamp-2 min-h-[36px] text-xs leading-relaxed text-[var(--cs-muted)]">
          {project.description || `${language.name} shared project.`}
        </p>

        {ownerLabel ? (
          <p className="inline-flex max-w-full items-center gap-1.5 text-xs text-[var(--cs-muted)]">
            <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Shared by {ownerLabel}</span>
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--cs-border)] pt-3">
        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[var(--cs-muted)]">
          {project.updatedAt > 0 ? (
            <span className="inline-flex items-center gap-1" title="Last modified">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{formatRelativeTime(project.updatedAt)}</span>
            </span>
          ) : null}
          {typeof project.fileCount === 'number' ? (
            <span className="inline-flex items-center gap-1">
              <FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {project.fileCount} {project.fileCount === 1 ? 'file' : 'files'}
              </span>
            </span>
          ) : null}
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={() => onOpen(project)}
          rightIcon={<ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
        >
          Open
        </Button>
      </div>
    </Card>
  );
}

function SharedProjectListRow({
  project,
  onOpen,
}: {
  project: SharedProjectSummary;
  onOpen: (project: SharedProjectSummary) => void;
}) {
  const language = getLanguageById(project.languageId);
  const ownerLabel = getOwnerAttribution(project);
  const permissions = getSharedRolePermissions(project);

  return (
    <Card
      padding="none"
      hoverable
      className="flex flex-col gap-3 rounded-[16px] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface-solid)]">
          <LanguageIcon languageId={project.languageId} className="h-4.5 w-4.5" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-[var(--cs-navy)]">
              {project.name}
            </h3>
            <span className="rounded-full border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--cs-logo-emerald)]">
              {language.name}
            </span>
            <RoleBadge permissions={permissions} compact />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--cs-muted)]">
            {ownerLabel ? (
              <span className="inline-flex items-center gap-1 truncate">
                <User className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Shared by {ownerLabel}</span>
              </span>
            ) : null}
            {project.description ? (
              <span className="truncate">{project.description}</span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
        <div className="flex items-center gap-3 text-xs text-[var(--cs-muted)]">
          {typeof project.fileCount === 'number' ? (
            <span className="inline-flex items-center gap-1">
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{project.fileCount}</span>
            </span>
          ) : null}
          {project.updatedAt > 0 ? (
            <span className="inline-flex items-center gap-1" title="Last modified">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatRelativeTime(project.updatedAt)}</span>
            </span>
          ) : null}
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={() => onOpen(project)}
          rightIcon={<ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
        >
          Open
        </Button>
      </div>
    </Card>
  );
}

export default function SharedWithMeSection({
  id = 'shared-with-me',
  state,
  viewMode,
  onOpenProject,
  onRetry,
}: SharedWithMeSectionProps) {
  return (
    <section id={id} aria-label="Shared With Me" className="scroll-mt-20">
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--cs-navy)]">
            <Users className="h-4 w-4 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
            <span>
              Shared With Me
              {state.status === 'ready' || state.status === 'empty'
                ? ` (${state.items.length})`
                : ''}
            </span>
          </h2>
          <p className="text-xs text-[var(--cs-muted)]">
            Projects shared with your account by other owners. Owner-only delete and management
            actions are hidden here.
          </p>
        </div>

        {state.canRetry && state.status !== 'loading' ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={onRetry}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            Retry
          </Button>
        ) : null}
      </div>

      {state.status === 'idle' || state.status === 'loading' ? (
        <Card padding="md" className="flex items-center justify-center gap-2.5 py-10">
          <Spinner size="md" label="Loading shared projects" />
          <span className="text-xs text-[var(--cs-muted)]">Loading shared projects...</span>
        </Card>
      ) : state.status === 'empty' ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No shared projects"
          description="Projects that other developers share with your account will appear here."
        />
      ) : state.status === 'unconfigured' ? (
        <EmptyState
          icon={<CloudOff className="h-6 w-6" />}
          title="Backend Not Configured"
          description={
            state.message ??
            'Configure VITE_API_BASE_URL to load projects shared with your account.'
          }
        />
      ) : state.status === 'unavailable' ? (
        <div
          role="status"
          data-shared-state="unavailable"
          className="rounded-[18px] border border-[var(--cs-border)] bg-[var(--cs-surface)] p-5 text-left"
        >
          <div className="flex items-start gap-3">
            <CloudOff
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--cs-muted)]"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-sm font-semibold text-[var(--cs-navy)]">
                Shared With Me Unavailable
              </p>
              <p className="text-xs leading-relaxed text-[var(--cs-muted)]">
                {state.message ??
                  'The shared projects endpoint (GET /projects/shared) is not available on the backend server yet.'}
              </p>
              <p className="text-[11px] text-[var(--cs-muted)]">
                This does not mean you have no shared projects — backend integration is pending.
              </p>
            </div>
          </div>
        </div>
      ) : state.status === 'unauthorized' || state.status === 'forbidden' ? (
        <div
          role="alert"
          data-shared-state={state.status}
          className="rounded-[18px] border border-[var(--cs-coral)]/45 bg-[var(--cs-coral)]/10 p-5 text-left text-[var(--cs-coral-text)]"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-semibold">
                {state.status === 'unauthorized' ? 'Authentication Required' : 'Access Restricted'}
              </p>
              <p className="text-xs leading-relaxed opacity-95">
                {state.message ??
                  (state.status === 'unauthorized'
                    ? 'Please sign in again to load projects shared with your account.'
                    : 'Your account does not have permission to list shared projects.')}
              </p>
            </div>
          </div>
        </div>
      ) : state.status === 'error' ? (
        <div
          role="alert"
          data-shared-state="error"
          className="rounded-[18px] border border-[var(--cs-coral)]/45 bg-[var(--cs-coral)]/10 p-5 text-left text-[var(--cs-coral-text)]"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="space-y-1">
                <p className="text-sm font-semibold">Unable to Load Shared Projects</p>
                <p className="text-xs leading-relaxed opacity-95">
                  {state.message ??
                    'An unexpected server or network error occurred while fetching shared projects.'}
                </p>
              </div>
              {state.canRetry ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onRetry}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  Retry
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-shared-state="ready">
          {state.items.map((project) => (
            <SharedProjectCard
              key={project.id}
              project={project}
              onOpen={onOpenProject}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2.5" data-shared-state="ready">
          {state.items.map((project) => (
            <SharedProjectListRow
              key={project.id}
              project={project}
              onOpen={onOpenProject}
            />
          ))}
        </div>
      )}
    </section>
  );
}
