import { ArrowUpRight, Clock, Download, FileCode2, Trash2 } from 'lucide-react';
import { formatRelativeTime } from '../../services/dashboardService';
import type { DashboardProject } from '../../types/dashboard';
import { getLanguageById } from '../../utils/languages';
import { Button, Card, Modal, Spinner } from '../ui';
import LanguageIcon from '../workspace/LanguageIcon';

interface ProjectItemProps {
  project: DashboardProject;
  isExportingZip?: boolean;
  onOpen: (project: DashboardProject) => void;
  onExportZip?: (project: DashboardProject) => void;
  onRequestDelete: (project: DashboardProject) => void;
}

export function ProjectCard({
  project,
  isExportingZip = false,
  onOpen,
  onExportZip,
  onRequestDelete,
}: ProjectItemProps) {
  const language = getLanguageById(project.languageId);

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

          <div className="flex shrink-0 items-center gap-1">
            {onExportZip ? (
              <button
                type="button"
                disabled={isExportingZip}
                onClick={() => onExportZip(project)}
                title={isExportingZip ? `Exporting ${project.name}...` : `Download ${project.name} as ZIP`}
                aria-label={`Download ${project.name} as ZIP`}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--cs-muted)] transition-colors hover:bg-[var(--cs-surface-solid)] hover:text-[var(--cs-logo-emerald)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
              >
                {isExportingZip ? (
                  <Spinner size="sm" label={`Exporting ${project.name}`} />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => onRequestDelete(project)}
              title={`Delete ${project.name}`}
              aria-label={`Delete ${project.name}`}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--cs-muted)] transition-colors hover:bg-[var(--cs-coral)]/15 hover:text-[var(--cs-coral-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <p className="line-clamp-2 min-h-[38px] text-xs leading-relaxed text-[var(--cs-muted)]">
          {project.description || `${language.name} project ready for editing.`}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--cs-border)] pt-3">
        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[var(--cs-muted)]">
          <span className="inline-flex items-center gap-1" title="Last modified">
            <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{formatRelativeTime(project.updatedAt)}</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {project.fileCount} {project.fileCount === 1 ? 'file' : 'files'}
            </span>
          </span>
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

export function ProjectListRow({
  project,
  isExportingZip = false,
  onOpen,
  onExportZip,
  onRequestDelete,
}: ProjectItemProps) {
  const language = getLanguageById(project.languageId);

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
          </div>
          <p className="mt-0.5 truncate text-xs text-[var(--cs-muted)]">
            {project.description || `${language.defaultCompiler}`}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
        <div className="flex items-center gap-3 text-xs text-[var(--cs-muted)]">
          <span className="inline-flex items-center gap-1">
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{project.fileCount}</span>
          </span>
          <span className="inline-flex items-center gap-1" title="Last modified">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatRelativeTime(project.updatedAt)}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="primary"
            size="sm"
            onClick={() => onOpen(project)}
            rightIcon={<ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            Open
          </Button>
          {onExportZip ? (
            <button
              type="button"
              disabled={isExportingZip}
              onClick={() => onExportZip(project)}
              title={isExportingZip ? `Exporting ${project.name}...` : `Download ${project.name} as ZIP`}
              aria-label={`Download ${project.name} as ZIP`}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-muted)] transition-colors hover:border-[var(--cs-border-hover)] hover:text-[var(--cs-logo-emerald)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
            >
              {isExportingZip ? (
                <Spinner size="sm" label={`Exporting ${project.name}`} />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onRequestDelete(project)}
            title={`Delete ${project.name}`}
            aria-label={`Delete ${project.name}`}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-muted)] transition-colors hover:border-[var(--cs-coral)]/50 hover:bg-[var(--cs-coral)]/15 hover:text-[var(--cs-coral-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </Card>
  );
}

interface DeleteProjectModalProps {
  project: DashboardProject | null;
  isDeleting?: boolean;
  isRemoteBackend?: boolean;
  onClose: () => void;
  onConfirmDelete: (project: DashboardProject) => Promise<void> | void;
}

export function DeleteProjectModal({
  project,
  isDeleting = false,
  isRemoteBackend = false,
  onClose,
  onConfirmDelete,
}: DeleteProjectModalProps) {
  return (
    <Modal
      open={project !== null}
      onClose={isDeleting ? () => {} : onClose}
      title="Delete Project?"
      description={
        project
          ? isRemoteBackend && project.source === 'backend'
            ? `Permanently remove "${project.name}" from your account.`
            : `Remove "${project.name}" from your local dashboard.`
          : undefined
      }
      size="sm"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isDeleting}>
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            loading={isDeleting}
            loadingText="Deleting..."
            onClick={() => {
              if (project && !isDeleting) {
                void Promise.resolve(onConfirmDelete(project))
                  .then(() => onClose())
                  .catch(() => {
                    // Error feedback is handled by the caller
                  });
              }
            }}
          >
            Delete Project
          </Button>
        </>
      }
    >
      <p className="text-xs leading-relaxed text-[var(--cs-muted)]">
        {isRemoteBackend && project?.source === 'backend'
          ? 'This deletes the project and all stored folders and source files from the backend database.'
          : 'This removes the project and its browser-saved workspace files from local storage.'}
      </p>
    </Modal>
  );
}
