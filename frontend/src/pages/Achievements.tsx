import { Award, CheckCircle2, Clock } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import WorkspaceSecondaryLayout from '../components/dashboard/WorkspaceSecondaryLayout';
import { Button, Card, EmptyState, Spinner } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import {
  activityService,
  type AchievementsFeedResult,
} from '../services/activityService';

type MilestoneFilter = 'all' | 'unlocked' | 'in-progress';

export default function Achievements() {
  const { accessToken, user, isAuthInitializing } = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [feed, setFeed] = useState<AchievementsFeedResult | null>(null);
  const [filter, setFilter] = useState<MilestoneFilter>('all');

  const loadAchievements = useCallback(async () => {
    if (isAuthInitializing) return;
    setIsLoading(true);
    try {
      const next = await activityService.loadAchievementsFeed(accessToken, user?.id);
      setFeed(next);
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Authentication required to load achievements.';
      setFeed({
        items: [],
        summary: {
          unlockedCount: 0,
          totalCount: 0,
          trackedProjectsCount: 0,
          recordedEventsCount: 0,
        },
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
    void loadAchievements();
  }, [loadAchievements]);

  const filteredItems = useMemo(() => {
    const items = feed?.items ?? [];
    if (filter === 'unlocked') return items.filter((item) => item.unlocked);
    if (filter === 'in-progress') return items.filter((item) => !item.unlocked);
    return items;
  }, [feed?.items, filter]);

  const unlockedCount = feed?.summary.unlockedCount ?? 0;
  const totalCount = feed?.summary.totalCount ?? 0;
  const completionPct = totalCount > 0 ? Math.round((unlockedCount / totalCount) * 100) : 0;

  return (
    <WorkspaceSecondaryLayout
      section="achievements"
      title="Developer Achievements"
      subtitle="Workspace milestones computed strictly from your active projects, file saves, languages, and code executions."
      icon={<Award className="h-3.5 w-3.5" aria-hidden="true" />}
      backendStatus={feed?.backendStatus ?? null}
      statusNote={feed?.statusNote ?? null}
      isRefreshing={isLoading}
      onRefresh={() => void loadAchievements()}
    >
      {/* Honest Summary Strip */}
      <section
        aria-label="Achievement summary"
        className="mb-6 grid grid-cols-1 gap-3.5 sm:grid-cols-3"
      >
        <Card padding="sm" className="rounded-[16px]">
          <p className="text-xs font-medium text-[var(--cs-muted)]">Unlocked Milestones</p>
          <p className="mt-1 text-2xl font-bold tracking-tight text-[var(--cs-navy)]">
            {unlockedCount}{' '}
            <span className="text-xs font-normal text-[var(--cs-muted)]">/ {totalCount}</span>
          </p>
        </Card>

        <Card padding="sm" className="rounded-[16px]">
          <p className="text-xs font-medium text-[var(--cs-muted)]">Overall Progress</p>
          <p className="mt-1 text-2xl font-bold tracking-tight text-[var(--cs-navy)]">
            {completionPct}%
          </p>
        </Card>

        <Card padding="sm" className="rounded-[16px]">
          <p className="text-xs font-medium text-[var(--cs-muted)]">Observed Session Events</p>
          <p className="mt-1 text-2xl font-bold tracking-tight text-[var(--cs-navy)]">
            {feed?.summary.recordedEventsCount ?? 0}
          </p>
        </Card>
      </section>

      {/* Filter Bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filter milestones"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: 'all', label: `All (${totalCount})` },
              { id: 'unlocked', label: `Unlocked (${unlockedCount})` },
              { id: 'in-progress', label: `In Progress (${Math.max(0, totalCount - unlockedCount)})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              aria-pressed={filter === tab.id}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cs-emerald)] ${
                filter === tab.id
                  ? 'border-[var(--cs-emerald)] bg-[var(--cs-emerald)] text-white'
                  : 'border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-muted)] hover:border-[var(--cs-border-hover)] hover:text-[var(--cs-navy)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Card padding="lg" className="flex items-center justify-center py-16">
          <Spinner size="lg" label="Loading achievements" />
        </Card>
      ) : feed?.errorMessage ? (
        <EmptyState
          icon={<Award className="h-6 w-6" />}
          title="Unable to load achievements"
          description={feed.errorMessage}
          action={
            feed.canRetry ? (
              <Button variant="primary" size="sm" onClick={() => void loadAchievements()}>
                Retry
              </Button>
            ) : undefined
          }
        />
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon={<Award className="h-6 w-6" />}
          title="No milestones in this view"
          description="Keep coding, saving files, and executing programs in your workspace to unlock achievements."
          action={
            filter !== 'all' ? (
              <Button variant="secondary" size="sm" onClick={() => setFilter('all')}>
                Show all milestones
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredItems.map((item) => {
            const pct = Math.min(100, Math.round((item.current / item.target) * 100));

            return (
              <Card
                key={item.id}
                padding="md"
                className="flex flex-col justify-between gap-4 rounded-[18px] text-left"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <span
                      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                        item.unlocked
                          ? 'border-[var(--cs-emerald)]/40 bg-[var(--cs-emerald)]/15 text-[var(--cs-logo-emerald)]'
                          : 'border-[var(--cs-border)] bg-[var(--cs-surface-solid)] text-[var(--cs-muted)]'
                      }`}
                    >
                      {item.unlocked ? (
                        <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                      ) : (
                        <Clock className="h-5 w-5" aria-hidden="true" />
                      )}
                    </span>

                    <span
                      data-achievement-state={item.unlocked ? 'unlocked' : 'in-progress'}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        item.unlocked
                          ? 'border-[var(--cs-emerald)]/40 bg-[var(--cs-emerald)]/12 text-[var(--cs-logo-emerald)]'
                          : 'border-[var(--cs-border)] bg-[var(--cs-surface-solid)] text-[var(--cs-muted)]'
                      }`}
                    >
                      {item.unlocked ? 'Unlocked' : 'In Progress'}
                    </span>
                  </div>

                  <div>
                    <h2 className="text-sm font-semibold text-[var(--cs-navy)]">{item.title}</h2>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--cs-muted)]">
                      {item.description}
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5 border-t border-[var(--cs-border)] pt-3">
                  <div className="flex items-center justify-between text-[11.5px] text-[var(--cs-muted)]">
                    <span>Progress</span>
                    <span className="font-semibold text-[var(--cs-navy)]">
                      {item.current} / {item.target}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${item.title} progress`}
                    aria-valuenow={item.current}
                    aria-valuemin={0}
                    aria-valuemax={item.target}
                    className="h-2 w-full overflow-hidden rounded-full bg-[var(--cs-border)]"
                  >
                    <div
                      className="h-full rounded-full bg-[var(--cs-emerald)] transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </WorkspaceSecondaryLayout>
  );
}
