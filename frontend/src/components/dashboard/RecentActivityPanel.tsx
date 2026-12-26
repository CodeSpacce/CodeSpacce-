import {
  Activity,
  FolderOpen,
  FolderPlus,
  Play,
  Save,
  Trash2,
} from 'lucide-react';
import { formatRelativeTime } from '../../services/dashboardService';
import type { DashboardActivityItem, DashboardActivityType } from '../../types/dashboard';
import { Card, CardContent, CardHeader, EmptyState } from '../ui';

interface RecentActivityPanelProps {
  activities: ReadonlyArray<DashboardActivityItem>;
  isRemoteBackend?: boolean;
  onSelectProject?: (projectId: string) => void;
}

function ActivityIcon({ type }: { type: DashboardActivityType }) {
  switch (type) {
    case 'project_created':
      return <FolderPlus className="h-3.5 w-3.5 text-[var(--cs-logo-emerald)]" aria-hidden="true" />;
    case 'project_opened':
      return <FolderOpen className="h-3.5 w-3.5 text-[var(--cs-logo-emerald)]" aria-hidden="true" />;
    case 'code_executed':
      return <Play className="h-3.5 w-3.5 text-[var(--cs-coral-text)]" aria-hidden="true" />;
    case 'project_deleted':
      return <Trash2 className="h-3.5 w-3.5 text-[var(--cs-coral-text)]" aria-hidden="true" />;
    case 'file_saved':
    default:
      return <Save className="h-3.5 w-3.5 text-[var(--cs-logo-emerald)]" aria-hidden="true" />;
  }
}

export default function RecentActivityPanel({
  activities,
  isRemoteBackend = false,
  onSelectProject,
}: RecentActivityPanelProps) {
  return (
    <Card padding="md" className="h-fit">
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
            <span>Recent Activity</span>
          </span>
        }
        description={
          isRemoteBackend
            ? 'Session actions only — persistent backend /activity API pending.'
            : 'Workspace actions from this browser session.'
        }
        action={
          <span className="rounded-full border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--cs-muted)]">
            {isRemoteBackend ? 'Session Feed' : 'Local Preview'}
          </span>
        }
      />

      <CardContent>
        {activities.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-5 w-5" />}
            title="No recent activity"
            description={
              isRemoteBackend
                ? 'Actions from your current browser session appear here while backend activity history API (/activity) is pending.'
                : 'Create or open a project to track activity here.'
            }
            className="border-0 bg-transparent px-3 py-6 shadow-none"
          />
        ) : (
          <ul className="space-y-2.5" aria-label="Recent project activity">
            {activities.slice(0, 8).map((item) => {
              const canOpen = Boolean(
                item.projectId && item.type !== 'project_deleted' && onSelectProject
              );

              return (
                <li
                  key={item.id}
                  className="flex items-start gap-2.5 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface-solid)] px-3 py-2.5 text-left"
                >
                  <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface)]">
                    <ActivityIcon type={item.type} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      {canOpen && item.projectId ? (
                        <button
                          type="button"
                          onClick={() => onSelectProject?.(item.projectId!)}
                          className="truncate text-left text-xs font-semibold text-[var(--cs-navy)] underline-offset-2 hover:text-[var(--cs-logo-emerald)] hover:underline"
                        >
                          {item.projectName}
                        </button>
                      ) : (
                        <span className="truncate text-xs font-semibold text-[var(--cs-navy)]">
                          {item.projectName}
                        </span>
                      )}
                      <span className="shrink-0 text-[10.5px] text-[var(--cs-muted)]">
                        {formatRelativeTime(item.timestamp)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--cs-muted)]">
                      {item.summary}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
