import {
  Activity as ActivityIcon,
  FolderOpen,
  FolderPlus,
  Play,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import WorkspaceSecondaryLayout, {
  type SecondaryLocationState,
} from '../components/dashboard/WorkspaceSecondaryLayout';
import { Button, Card, EmptyState, Spinner } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import LanguageIcon from '../components/workspace/LanguageIcon';
import { activityService, type ActivityFeedResult } from '../services/activityService';
import { formatRelativeTime } from '../services/dashboardService';
import type { DashboardActivityType } from '../types/dashboard';
import { getLanguageById } from '../utils/languages';

type ActivityFilter = 'all' | DashboardActivityType;

const FILTER_OPTIONS: ReadonlyArray<{ id: ActivityFilter; label: string }> = [
  { id: 'all', label: 'All Events' },
  { id: 'project_created', label: 'Created' },
  { id: 'project_opened', label: 'Opened' },
  { id: 'file_saved', label: 'Saved' },
  { id: 'code_executed', label: 'Executed' },
  { id: 'project_deleted', label: 'Deleted' },
];

function ActivityTypeIcon({ type }: { type: DashboardActivityType }) {
  switch (type) {
    case 'project_created':
      return <FolderPlus className="h-4 w-4 text-[var(--cs-logo-emerald)]" aria-hidden="true" />;
    case 'project_opened':
      return <FolderOpen className="h-4 w-4 text-[var(--cs-logo-emerald)]" aria-hidden="true" />;
    case 'code_executed':
      return <Play className="h-4 w-4 text-[var(--cs-coral-text)]" aria-hidden="true" />;
    case 'project_deleted':
      return <Trash2 className="h-4 w-4 text-[var(--cs-coral-text)]" aria-hidden="true" />;
    case 'file_saved':
    default:
      return <Save className="h-4 w-4 text-[var(--cs-logo-emerald)]" aria-hidden="true" />;
  }
}

function getTypeLabel(type: DashboardActivityType): string {
  switch (type) {
    case 'project_created':
      return 'Project Created';
    case 'project_opened':
      return 'Workspace Opened';
    case 'code_executed':
      return 'Code Executed';
    case 'project_deleted':
      return 'Project Deleted';
    case 'file_saved':
    default:
      return 'File Saved';
  }
}

export default function Activity() {
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = (location.state as SecondaryLocationState | null) ?? null;
  const { accessToken, user, isAuthInitializing } = useAuth();

  const [isLoading, setIsLoading] = useState(true);
  const [feed, setFeed] = useState<ActivityFeedResult | null>(null);
  const [typeFilter, setTypeFilter] = useState<ActivityFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const loadFeed = useCallback(async () => {
    if (isAuthInitializing) return;
    setIsLoading(true);
    try {
      const next = await activityService.loadActivityFeed(accessToken, user?.id);
      setFeed(next);
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Authentication required to load workspace activity.';
      setFeed({
        items: [],
        projectsCount: 0,
        backendStatus: 'unauthorized',
        statusNote: message,
        errorMessage: message,
        canRetry: true,
      });
    } finally {
      setIsLoading(false);
    }
  }, [isAuthInitializing, accessToken, user?.id]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const filteredItems = useMemo(() => {
    const items = feed?.items ?? [];
    const normalizedQuery = searchQuery.trim().toLowerCase();

    return items.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (!normalizedQuery) return true;
      return (
        item.projectName.toLowerCase().includes(normalizedQuery) ||
        item.summary.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [feed?.items, typeFilter, searchQuery]);

  const handleOpenProject = (projectId: string) => {
    navigate(`/workspace?project=${encodeURIComponent(projectId)}`, {
      state: routeState?.registration ? { registration: routeState.registration } : undefined,
    });
  };

  return (
    <WorkspaceSecondaryLayout
      section="activity"
      title="Activity Timeline"
      subtitle="Track project creation, file saves, workspace opens, and compiler executions across your session."
      icon={<ActivityIcon className="h-3.5 w-3.5" aria-hidden="true" />}
      backendStatus={feed?.backendStatus ?? null}
      statusNote={feed?.statusNote ?? null}
      isRefreshing={isLoading}
      onRefresh={() => void loadFeed()}
    >
      {/* Controls Bar */}
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="group"
          aria-label="Filter activity by event type"
          className="flex flex-wrap items-center gap-1.5"
        >
          {FILTER_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setTypeFilter(option.id)}
              aria-pressed={typeFilter === option.id}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cs-emerald)] ${
                typeFilter === option.id
                  ? 'border-[var(--cs-emerald)] bg-[var(--cs-emerald)] text-white'
                  : 'border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-muted)] hover:border-[var(--cs-border-hover)] hover:text-[var(--cs-navy)]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="cs-field h-10 w-full px-3 sm:w-64">
          <Search className="h-4 w-4 shrink-0 text-[var(--cs-muted)]" aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter activity..."
            aria-label="Filter activity"
            className="h-full w-full min-w-0 bg-transparent text-xs text-[var(--cs-navy)] placeholder:text-[var(--cs-placeholder)] focus:outline-none sm:text-sm"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear activity filter"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--cs-muted)] hover:text-[var(--cs-navy)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <Card padding="lg" className="flex items-center justify-center py-16">
          <Spinner size="lg" label="Loading workspace activity" />
        </Card>
      ) : feed?.errorMessage ? (
        <EmptyState
          icon={<ActivityIcon className="h-6 w-6" />}
          title="Unable to load activity"
          description={feed.errorMessage}
          action={
            feed.canRetry ? (
              <Button variant="primary" size="sm" onClick={() => void loadFeed()}>
                Retry
              </Button>
            ) : undefined
          }
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon={<ActivityIcon className="h-6 w-6" />}
          title={
            (feed?.items.length ?? 0) === 0
              ? 'No workspace activity recorded yet'
              : 'No matching activity entries'
          }
          description={
            (feed?.items.length ?? 0) === 0
              ? 'Create a project, save a file in Monaco Editor, or run code to populate your activity timeline.'
              : 'Try clearing the search query or switching event filters.'
          }
          action={
            (feed?.items.length ?? 0) > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setTypeFilter('all');
                  setSearchQuery('');
                }}
              >
                Reset filters
              </Button>
            ) : (
              <Button variant="primary" size="sm" onClick={() => navigate('/dashboard')}>
                Go to Dashboard
              </Button>
            )
          }
        />
      ) : (
        <ul className="space-y-3" aria-label="Workspace activity timeline">
          {filteredItems.map((item) => {
            const langDef = item.languageId ? getLanguageById(item.languageId) : null;
            const canOpen = Boolean(item.projectId && item.type !== 'project_deleted');

            return (
              <li
                key={item.id}
                className="cs-glass-card flex flex-col gap-3 rounded-[16px] px-4 py-3.5 text-left transition-colors hover:border-[var(--cs-border-hover)] sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface-solid)]">
                    <ActivityTypeIcon type={item.type} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--cs-navy)]">
                        {item.projectName}
                      </span>
                      <span className="rounded-full border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--cs-muted)]">
                        {getTypeLabel(item.type)}
                      </span>
                      {langDef ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--cs-logo-emerald)]">
                          <LanguageIcon languageId={langDef.id} className="h-3 w-3" />
                          <span>{langDef.name}</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-[var(--cs-muted)]">{item.summary}</p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <span className="text-xs text-[var(--cs-muted)]">
                    {formatRelativeTime(item.timestamp)}
                  </span>
                  {canOpen && item.projectId ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleOpenProject(item.projectId!)}
                    >
                      Open
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </WorkspaceSecondaryLayout>
  );
}
