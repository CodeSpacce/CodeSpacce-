import { ArrowLeft, Code2, Info, RefreshCw } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { isApiConfigured } from '../../api/client';
import { useAuth } from '../../contexts/AuthContext';
import type { FeatureBackendStatus } from '../../services/activityService';
import { dashboardService } from '../../services/dashboardService';
import type { RegisterLocationState } from '../../types/auth';
import type { DashboardNotification, ProjectViewMode } from '../../types/dashboard';
import { Button } from '../ui';
import DashboardHeader from './DashboardHeader';

export interface SecondaryLocationState extends RegisterLocationState {
  fromProjectId?: string;
}

interface WorkspaceSecondaryLayoutProps {
  section: 'activity' | 'achievements';
  title: string;
  subtitle: string;
  icon: ReactNode;
  backendStatus: FeatureBackendStatus | null;
  statusNote: string | null;
  isRefreshing: boolean;
  onRefresh: () => void;
  children: ReactNode;
}

export default function WorkspaceSecondaryLayout({
  section,
  title,
  subtitle,
  icon,
  backendStatus,
  statusNote,
  isRefreshing,
  onRefresh,
  children,
}: WorkspaceSecondaryLayoutProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = (location.state as SecondaryLocationState | null) ?? null;
  const { user, accessToken, isAuthInitializing, logout } = useAuth();

  const sessionUser =
    routeState?.registration ??
    (user
      ? {
          fullName: user.fullName,
          email: user.email,
          github: user.github,
        }
      : undefined);

  const [notifications, setNotifications] = useState<DashboardNotification[]>([]);
  const [viewMode, setViewMode] = useState<ProjectViewMode>(() =>
    dashboardService.loadViewMode()
  );

  useEffect(() => {
    if (isAuthInitializing) return;
    let cancelled = false;
    const controller = new AbortController();
    void dashboardService
      .loadDashboardSnapshot(accessToken, user?.id, controller.signal)
      .then((snap) => {
        if (!cancelled) {
          setNotifications(snap.notifications);
        }
      })
      .catch(() => {
        // Header notifications remain empty if dashboard snapshot cannot load.
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [accessToken, user?.id, isAuthInitializing]);

  const handleOpenWorkspace = useCallback(() => {
    const projectId = routeState?.fromProjectId;
    const target = projectId
      ? `/workspace?project=${encodeURIComponent(projectId)}`
      : '/workspace';
    navigate(target, {
      state: sessionUser ? { registration: sessionUser } : undefined,
    });
  }, [navigate, routeState?.fromProjectId, sessionUser]);

  const handleOpenDashboard = useCallback(() => {
    navigate('/dashboard', {
      state: sessionUser ? { registration: sessionUser } : undefined,
    });
  }, [navigate, sessionUser]);

  const handleChangeViewMode = (mode: ProjectViewMode) => {
    setViewMode(mode);
    dashboardService.saveViewMode(mode);
  };

  const handleMarkNotificationRead = (id: string) => {
    setNotifications((prev) => {
      const next = prev.map((item) => (item.id === id ? { ...item, read: true } : item));
      dashboardService.saveNotifications(next, user?.id);
      return next;
    });
  };

  const handleMarkAllNotificationsRead = () => {
    setNotifications((prev) => {
      const next = prev.map((item) => ({ ...item, read: true }));
      dashboardService.saveNotifications(next, user?.id);
      return next;
    });
  };

  const handleClearNotifications = () => {
    setNotifications([]);
    dashboardService.saveNotifications([], user?.id);
  };

  const handleExitSession = async () => {
    if (isApiConfigured()) {
      await logout();
      navigate('/login', { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  };

  const badgeLabel =
    backendStatus === 'backend-ready'
      ? 'Synced with Backend'
      : backendStatus === 'backend-unavailable'
        ? 'Session Feed • Backend API Pending'
        : backendStatus === 'unauthorized'
          ? 'Auth Required'
          : backendStatus === 'error'
            ? 'Connection Issue'
            : 'Local Preview';

  return (
    <div className="cs-auth-shell min-h-screen justify-start">
      <a
        href="#secondary-page-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-xl focus:border focus:border-[var(--cs-border)] focus:bg-[var(--cs-surface-solid)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--cs-navy)] focus:outline-2 focus:outline-[var(--cs-coral)]"
      >
        Skip to content
      </a>

      <DashboardHeader
        activeNav={section}
        sessionUser={sessionUser}
        isRemoteBackend={isApiConfigured()}
        notifications={notifications}
        viewMode={viewMode}
        onChangeViewMode={handleChangeViewMode}
        onNewProject={handleOpenDashboard}
        onOpenIde={handleOpenWorkspace}
        onMarkNotificationRead={handleMarkNotificationRead}
        onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
        onClearNotifications={handleClearNotifications}
        onExitSession={() => void handleExitSession()}
      />

      <main
        id="secondary-page-main"
        tabIndex={-1}
        className="relative z-10 mx-auto w-full max-w-7xl flex-1 px-4 py-6 outline-none sm:px-6 sm:py-8 lg:px-8"
      >
        {/* Mobile & Tablet Quick Navigation */}
        <nav
          aria-label="Workspace section switcher"
          className="mb-5 flex flex-wrap items-center gap-2 lg:hidden"
        >
          <Link
            to="/dashboard"
            className="rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cs-muted)] hover:text-[var(--cs-navy)]"
          >
            Dashboard
          </Link>
          <Link
            to="/activity"
            aria-current={section === 'activity' ? 'page' : undefined}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
              section === 'activity'
                ? 'border-[var(--cs-emerald)] bg-[var(--cs-emerald)]/12 text-[var(--cs-logo-emerald)]'
                : 'border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-muted)] hover:text-[var(--cs-navy)]'
            }`}
          >
            Activity
          </Link>
          <Link
            to="/achievements"
            aria-current={section === 'achievements' ? 'page' : undefined}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
              section === 'achievements'
                ? 'border-[var(--cs-emerald)] bg-[var(--cs-emerald)]/12 text-[var(--cs-logo-emerald)]'
                : 'border-[var(--cs-border)] bg-[var(--cs-surface)] text-[var(--cs-muted)] hover:text-[var(--cs-navy)]'
            }`}
          >
            Achievements
          </Link>
        </nav>

        {/* Page Hero Header */}
        <section
          aria-label={`${title} overview`}
          className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between"
        >
          <div className="space-y-2 text-left">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3 py-1 text-xs font-medium text-[var(--cs-muted)]">
              <span className="text-[var(--cs-logo-emerald)]">{icon}</span>
              <span>{badgeLabel}</span>
            </div>
            <h1 className="text-2xl font-bold tracking-[-0.03em] text-[var(--cs-navy)] sm:text-3xl">
              {title}
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-[var(--cs-muted)]">{subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              size="md"
              onClick={handleOpenDashboard}
              leftIcon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />}
            >
              Dashboard
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={onRefresh}
              disabled={isRefreshing}
              leftIcon={
                <RefreshCw
                  className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              }
            >
              Refresh
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={handleOpenWorkspace}
              leftIcon={<Code2 className="h-4 w-4" aria-hidden="true" />}
            >
              {routeState?.fromProjectId ? 'Return to Workspace' : 'Open IDE Workspace'}
            </Button>
          </div>
        </section>

        {statusNote ? (
          <div
            role="status"
            className="mb-6 flex items-start gap-2.5 rounded-2xl border border-[var(--cs-border)] bg-[var(--cs-surface)] px-4 py-3 text-left text-xs text-[var(--cs-muted)]"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
            <span>{statusNote}</span>
          </div>
        ) : null}

        {children}
      </main>
    </div>
  );
}
