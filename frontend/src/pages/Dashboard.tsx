import {
  ArrowRight,
  Clock,
  Code2,
  FolderKanban,
  FolderPlus,
  LayoutGrid,
  List,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { isAbortApiError } from '../api/client';
import { Button, Card, EmptyState, Spinner, useToast } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import CreateProjectModal from '../components/dashboard/CreateProjectModal';
import DashboardHeader from '../components/dashboard/DashboardHeader';
import {
  DeleteProjectModal,
  ProjectCard,
  ProjectListRow,
} from '../components/dashboard/ProjectViews';
import RecentActivityPanel from '../components/dashboard/RecentActivityPanel';
import SharedWithMeSection from '../components/dashboard/SharedWithMeSection';
import { GitHubModal } from '../components/workspace/GitHubModal';
import LanguageIcon from '../components/workspace/LanguageIcon';
import {
  dashboardService,
  formatRelativeTime,
  normalizeProjectViewMode,
  VIEW_MODE_STORAGE_KEY,
} from '../services/dashboardService';
import { sharingService } from '../services/sharingService';
import { workspaceService } from '../services/workspaceService';
import type { RegisterLocationState } from '../types/auth';
import type {
  CreateProjectInput,
  DashboardActivityItem,
  DashboardNotification,
  DashboardProject,
  ProjectViewMode,
} from '../types/dashboard';
import type { SharedProjectsState, SharedProjectSummary } from '../types/sharing';
import { getLanguageById, LANGUAGES } from '../utils/languages';
import { triggerBrowserDownload } from '../utils/zipArchive';

export default function Dashboard() {
  const location = useLocation();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { user, accessToken, isAuthInitializing, logout } = useAuth();
  const isRemoteBackend = dashboardService.isRemoteDashboardAvailable(accessToken);

  const state = location.state as RegisterLocationState | null;
  const sessionUser =
    (user
      ? { fullName: user.fullName, email: user.email, github: user.github }
      : undefined) ?? state?.registration;

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [projects, setProjects] = useState<DashboardProject[]>([]);
  const [activities, setActivities] = useState<DashboardActivityItem[]>([]);
  const [notifications, setNotifications] = useState<DashboardNotification[]>([]);
  const [sharedProjectsState, setSharedProjectsState] = useState<SharedProjectsState>({
    status: 'loading',
    items: [],
    error: null,
    message: null,
    canRetry: false,
  });
  const sharedRequestIdRef = useRef(0);

  const [searchParams, setSearchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<ProjectViewMode>(() =>
    dashboardService.resolveInitialViewMode(searchParams.toString())
  );

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isGitHubModalOpen, setIsGitHubModalOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DashboardProject | null>(null);
  const [exportingProjectId, setExportingProjectId] = useState<string | null>(null);
  const [totalProjectsCount, setTotalProjectsCount] = useState<number | null>(null);
  const [hasMoreProjects, setHasMoreProjects] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const [reloadNonce, setReloadNonce] = useState(0);
  const searchQuerySeqRef = useRef(0);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setDebouncedSearchQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (isAuthInitializing) {
      return;
    }
    if (dashboardService.isRemoteDashboardAvailable() && (!accessToken || user?.id == null)) {
      setProjects([]);
      setActivities([]);
      setNotifications([]);
      setTotalProjectsCount(null);
      setHasMoreProjects(false);
      setLoadError('Sign in to load your backend projects.');
      setIsLoading(false);
      return;
    }

    let active = true;
    const controller = new AbortController();
    const requestSeq = ++searchQuerySeqRef.current;
    if (!debouncedSearchQuery) {
      setIsLoading(true);
    }
    setLoadError(null);

    dashboardService
      .loadDashboardSnapshot(
        accessToken,
        user?.id,
        controller.signal,
        debouncedSearchQuery || undefined
      )
      .then((snapshot) => {
        if (!active || controller.signal.aborted || searchQuerySeqRef.current !== requestSeq) {
          return;
        }
        setProjects(snapshot.projects);
        setActivities(snapshot.activities);
        setNotifications(snapshot.notifications);
        setTotalProjectsCount(snapshot.totalProjectsCount ?? null);
        setHasMoreProjects(Boolean(snapshot.hasMoreProjects));
      })
      .catch((error) => {
        if (
          !active ||
          controller.signal.aborted ||
          isAbortApiError(error) ||
          searchQuerySeqRef.current !== requestSeq
        ) {
          return;
        }
        setProjects([]);
        setActivities([]);
        setNotifications([]);
        setTotalProjectsCount(null);
        setHasMoreProjects(false);
        setLoadError(
          error instanceof Error ? error.message : 'Failed to load dashboard projects.'
        );
      })
      .finally(() => {
        if (active && searchQuerySeqRef.current === requestSeq) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [accessToken, debouncedSearchQuery, isAuthInitializing, user?.id, reloadNonce]);

  const handleLoadMoreProjects = useCallback(async () => {
    if (isLoadingMore || !hasMoreProjects || !accessToken || user?.id == null) return;
    const requestSeq = searchQuerySeqRef.current;
    setIsLoadingMore(true);
    try {
      const nextSnapshot = await dashboardService.loadDashboardSnapshot(
        accessToken,
        user.id,
        undefined,
        debouncedSearchQuery || undefined,
        { offset: projects.length }
      );
      if (searchQuerySeqRef.current !== requestSeq) return;
      setProjects((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const merged = [...prev];
        for (const item of nextSnapshot.projects) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setTotalProjectsCount(nextSnapshot.totalProjectsCount ?? null);
      setHasMoreProjects(Boolean(nextSnapshot.hasMoreProjects));
    } catch (error) {
      if (searchQuerySeqRef.current !== requestSeq) return;
      notify({
        variant: 'error',
        title: 'Unable to load more projects',
        message: error instanceof Error ? error.message : 'Failed to fetch next page.',
      });
    } finally {
      if (searchQuerySeqRef.current === requestSeq) {
        setIsLoadingMore(false);
      }
    }
  }, [
    accessToken,
    debouncedSearchQuery,
    hasMoreProjects,
    isLoadingMore,
    notify,
    projects.length,
    user?.id,
  ]);

  const fetchSharedProjects = useCallback(async () => {
    if (isAuthInitializing) return;
    const requestId = ++sharedRequestIdRef.current;
    setSharedProjectsState((prev) => ({
      ...prev,
      status: 'loading',
      error: null,
      message: null,
      canRetry: false,
    }));
    const nextState = await sharingService.loadSharedProjects({
      accessToken,
      apiConfigured: isRemoteBackend,
    });
    if (sharedRequestIdRef.current === requestId) {
      setSharedProjectsState(nextState);
    }
  }, [accessToken, isAuthInitializing, isRemoteBackend]);

  useEffect(() => {
    void fetchSharedProjects();
  }, [fetchSharedProjects, user?.id]);

  const recentProjects = useMemo(
    () =>
      [...projects]
        .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
        .slice(0, 3),
    [projects]
  );

  const filteredProjects = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const sorted = [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!query) return sorted;
    return sorted.filter((project) => {
      const langName = getLanguageById(project.languageId).name.toLowerCase();
      return (
        project.name.toLowerCase().includes(query) ||
        langName.includes(query) ||
        (project.description?.toLowerCase().includes(query) ?? false)
      );
    });
  }, [projects, searchQuery]);

  const activeLanguageCount = useMemo(
    () => new Set(projects.map((project) => project.languageId)).size,
    [projects]
  );

  const totalFilesCount = useMemo(
    () => projects.reduce((sum, project) => sum + project.fileCount, 0),
    [projects]
  );

  const handleChangeViewMode = (mode: ProjectViewMode) => {
    setViewMode(mode);
    dashboardService.saveViewMode(mode);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('view', mode);
        return next;
      },
      { replace: true }
    );
  };

  const queryView = normalizeProjectViewMode(searchParams.get('view'));

  useEffect(() => {
    if (!queryView) return;
    setViewMode(queryView);
    dashboardService.saveViewMode(queryView);
  }, [queryView]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== VIEW_MODE_STORAGE_KEY) return;
      const nextMode = normalizeProjectViewMode(event.newValue);
      if (nextMode) {
        setViewMode(nextMode);
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const handleCreateProject = async (input: CreateProjectInput) => {
    setIsCreating(true);
    try {
      const { project, activity, notification } = await dashboardService.createProject(
        input,
        accessToken,
        user?.id
      );
      setProjects((prev) => [project, ...prev]);
      setActivities((prev) => [activity, ...prev]);
      setNotifications((prev) => [notification, ...prev]);
      notify({
        variant: 'success',
        title: 'Project Created',
        message: project.isDemo
          ? `"${project.name}" added to your local workspace.`
          : `"${project.name}" created in your workspace.`,
      });
    } catch (error) {
      notify({
        variant: 'error',
        title: 'Create Failed',
        message: error instanceof Error ? error.message : 'Unable to create project.',
      });
      throw error;
    } finally {
      setIsCreating(false);
    }
  };

  const handleOpenProject = (project: DashboardProject) => {
    dashboardService.touchProjectOpened(project.id, project.name, project.languageId, user?.id);
    navigate(`/workspace?project=${encodeURIComponent(project.id)}`, {
      state: {
        ...state,
        project,
      },
    });
  };

  const handleOpenSharedProject = (shared: SharedProjectSummary) => {
    const project = sharingService.sharedProjectToDashboardProject(shared);
    navigate(`/workspace?project=${encodeURIComponent(shared.id)}`, {
      state: {
        ...state,
        project,
      },
    });
  };

  const handleConfirmDeleteProject = async (project: DashboardProject) => {
    if (project.role && project.role !== 'owner') {
      const message = 'Only the project owner can delete a shared project.';
      notify({ variant: 'error', title: 'Delete Failed', message });
      throw new Error(message);
    }
    setIsDeleting(true);
    try {
      const { remaining, activity } = await dashboardService.deleteProject(
        project.id,
        accessToken,
        { name: project.name, languageId: project.languageId },
        user?.id
      );
      setProjects((prev) => remaining ?? prev.filter((p) => p.id !== project.id));
      if (activity) {
        setActivities((prev) => [activity, ...prev]);
      }
      notify({
        variant: 'info',
        message: project.isDemo
          ? `Deleted "${project.name}" from local dashboard.`
          : `Deleted "${project.name}".`,
      });
    } catch (error) {
      notify({
        variant: 'error',
        title: 'Delete Failed',
        message: error instanceof Error ? error.message : `Unable to delete "${project.name}".`,
      });
      throw error;
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportProjectZip = async (project: DashboardProject) => {
    if (exportingProjectId) return;
    setExportingProjectId(project.id);
    try {
      const result = workspaceService.isRemoteProject(project.id, accessToken)
        ? await workspaceService.exportRemoteProjectZip(project.id, project.name)
        : project.source === 'backend'
          ? (() => {
              throw new Error('Sign in to export backend-stored projects as ZIP.');
            })()
          : workspaceService.exportLocalProjectZip(
              project.id,
              project.name,
              project.languageId
            );

      triggerBrowserDownload(result.blob, result.filename);
      notify({
        variant: 'success',
        message: `Downloaded ${result.filename}`,
      });
    } catch (error) {
      notify({
        variant: 'error',
        message:
          error instanceof Error
            ? error.message
            : `Failed to export "${project.name}" as ZIP.`,
      });
    } finally {
      setExportingProjectId(null);
    }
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
    const hadSession = Boolean(sessionUser?.fullName || sessionUser?.email || user);
    const result = await logout();
    setProjects([]);
    setActivities([]);
    setNotifications([]);
    if (!result.ok && result.error) {
      notify({ variant: 'error', message: result.error });
    } else if (hadSession) {
      notify({
        variant: 'info',
        message: result.backendRevoked
          ? 'Signed out successfully.'
          : 'Cleared local frontend session.',
      });
    }
    navigate('/login', { replace: true });
  };

  return (
    <div className="cs-auth-shell min-h-screen justify-start">
      <a
        href="#dashboard-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-xl focus:border focus:border-[var(--cs-border)] focus:bg-[var(--cs-surface-solid)] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--cs-navy)] focus:outline-2 focus:outline-[var(--cs-coral)]"
      >
        Skip to dashboard content
      </a>

      <DashboardHeader
        sessionUser={sessionUser}
        isRemoteBackend={isRemoteBackend}
        notifications={notifications}
        viewMode={viewMode}
        onChangeViewMode={handleChangeViewMode}
        onNewProject={() => setIsCreateModalOpen(true)}
        onOpenGitHub={() => setIsGitHubModalOpen(true)}
        onOpenIde={() => navigate('/workspace', { state })}
        onMarkNotificationRead={handleMarkNotificationRead}
        onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
        onClearNotifications={handleClearNotifications}
        onExitSession={handleExitSession}
      />

      <main
        id="dashboard-main"
        tabIndex={-1}
        className="relative z-10 mx-auto w-full max-w-7xl flex-1 px-4 py-6 outline-none sm:px-6 sm:py-8 lg:px-8"
      >
        {/* Welcome Banner + Overview */}
        <section
          aria-label="Dashboard overview"
          className="mb-7 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between"
        >
          <div className="space-y-2 text-left">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3 py-1 text-xs font-medium text-[var(--cs-muted)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--cs-logo-emerald)]" aria-hidden="true" />
              <span>
                {dashboardService.isRemoteDashboardAvailable(accessToken)
                  ? 'PostgreSQL Workspace • Backend Connected'
                  : 'Local Demo Workspace • Backend API pending'}
              </span>
            </div>

            <h1 className="text-2xl font-bold tracking-[-0.03em] text-[var(--cs-navy)] sm:text-3xl">
              {sessionUser?.fullName
                ? `Welcome back, ${sessionUser.fullName}`
                : 'Developer Dashboard'}
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-[var(--cs-muted)]">
              Manage your coding projects, pick up where you left off in Monaco Editor, or launch a
              fresh multi-language workspace.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="primary"
              size="md"
              onClick={() => setIsCreateModalOpen(true)}
              leftIcon={<FolderPlus className="h-4 w-4" aria-hidden="true" />}
            >
              New Project
            </Button>

            <Button
              variant="secondary"
              size="md"
              onClick={() => navigate('/workspace', { state })}
              leftIcon={<Code2 className="h-4 w-4 text-[var(--cs-logo-emerald)]" aria-hidden="true" />}
            >
              Quick Scratchpad IDE
            </Button>

            {!sessionUser?.email ? (
              <Link
                to="/login"
                className="inline-flex h-11 items-center gap-1.5 rounded-[14px] border border-[var(--cs-border)] bg-[var(--cs-surface)] px-4 text-sm font-medium text-[var(--cs-navy)] transition-colors hover:border-[var(--cs-border-hover)] hover:text-[var(--cs-logo-emerald)]"
              >
                <span>Sign In</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        </section>

        {/* Compact Summary Strip */}
        <section
          aria-label="Workspace summary"
          className="mb-7 grid grid-cols-1 gap-3.5 sm:grid-cols-3"
        >
          <Card padding="sm" className="rounded-[16px]">
            <p className="text-xs font-medium text-[var(--cs-muted)]">Total Projects</p>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[var(--cs-navy)]">
              {projects.length}
            </p>
          </Card>

          <Card padding="sm" className="rounded-[16px]">
            <p className="text-xs font-medium text-[var(--cs-muted)]">Languages Used</p>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[var(--cs-navy)]">
              {activeLanguageCount}{' '}
              <span className="text-xs font-normal text-[var(--cs-muted)]">
                / {LANGUAGES.length} supported
              </span>
            </p>
          </Card>

          <Card padding="sm" className="rounded-[16px]">
            <p className="text-xs font-medium text-[var(--cs-muted)]">Tracked Project Files</p>
            <p className="mt-1 text-2xl font-bold tracking-tight text-[var(--cs-navy)]">
              {totalFilesCount}
            </p>
          </Card>
        </section>

        {isLoading ? (
          <Card padding="lg" className="flex items-center justify-center py-16">
            <Spinner size="lg" label="Loading dashboard projects" />
          </Card>
        ) : loadError ? (
          <EmptyState
            icon={<FolderKanban className="h-6 w-6" />}
            title="Unable to load dashboard"
            description={loadError}
            action={
              <Button variant="primary" size="sm" onClick={() => setReloadNonce((n) => n + 1)}>
                Retry
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left / Main Column: Recent Projects + Searchable Project Browser */}
            <div className="space-y-7 lg:col-span-8">
              {/* Recent Projects */}
              {recentProjects.length > 0 ? (
                <section aria-label="Recent projects">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold tracking-wide text-[var(--cs-navy)] uppercase">
                      Recent Projects
                    </h2>
                    <span className="text-xs text-[var(--cs-muted)]">Recently opened</span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {recentProjects.map((project) => {
                      const lang = getLanguageById(project.languageId);
                      return (
                        <button
                          key={project.id}
                          type="button"
                          onClick={() => handleOpenProject(project)}
                          className="cs-glass-card group flex flex-col justify-between gap-3 rounded-[16px] p-4 text-left transition-colors hover:border-[var(--cs-border-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--cs-border)] bg-[var(--cs-surface-solid)]">
                              <LanguageIcon languageId={project.languageId} className="h-4 w-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-[var(--cs-navy)] group-hover:text-[var(--cs-logo-emerald)]">
                                {project.name}
                              </p>
                              <p className="text-[11px] font-medium text-[var(--cs-muted)]">
                                {lang.name}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between text-[11px] text-[var(--cs-muted)]">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              <span>{formatRelativeTime(project.lastOpenedAt)}</span>
                            </span>
                            <span className="font-medium text-[var(--cs-logo-emerald)]">
                              Open →
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {/* All Projects Browser (Search + Grid/List Toggle) */}
              <section aria-label="All projects">
                <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--cs-navy)]">
                      Your Projects ({filteredProjects.length})
                    </h2>
                    <p className="text-xs text-[var(--cs-muted)]">
                      Select any project to launch it in the Monaco coding workspace.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {/* Search Input */}
                    <div className="cs-field h-10 w-full px-3 sm:w-64">
                      <Search
                        className="h-4 w-4 shrink-0 text-[var(--cs-muted)]"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search projects..."
                        aria-label="Search projects"
                        className="h-full w-full min-w-0 bg-transparent text-xs text-[var(--cs-navy)] placeholder:text-[var(--cs-placeholder)] focus:outline-none sm:text-sm"
                      />
                      {searchQuery ? (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Clear project search"
                          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--cs-muted)] hover:text-[var(--cs-navy)]"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>

                    {/* Grid / List View Switcher */}
                    <div
                      role="group"
                      aria-label="Project view layout"
                      data-view-mode={viewMode}
                      className="inline-flex shrink-0 items-center rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-1"
                    >
                      <button
                        type="button"
                        onClick={() => handleChangeViewMode('grid')}
                        aria-label="Grid view"
                        aria-pressed={viewMode === 'grid'}
                        title="Grid view"
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cs-emerald)] ${
                          viewMode === 'grid'
                            ? 'bg-[var(--cs-emerald)] text-white'
                            : 'text-[var(--cs-muted)] hover:text-[var(--cs-navy)]'
                        }`}
                      >
                        <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleChangeViewMode('list')}
                        aria-label="List view"
                        aria-pressed={viewMode === 'list'}
                        title="List view"
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cs-emerald)] ${
                          viewMode === 'list'
                            ? 'bg-[var(--cs-emerald)] text-white'
                            : 'text-[var(--cs-muted)] hover:text-[var(--cs-navy)]'
                        }`}
                      >
                        <List className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>

                {projects.length === 0 ? (
                  <EmptyState
                    icon={<FolderKanban className="h-6 w-6" />}
                    title="No projects yet"
                    description="Create your first multi-language coding project to get started."
                    action={
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => setIsCreateModalOpen(true)}
                        leftIcon={<FolderPlus className="h-4 w-4" aria-hidden="true" />}
                      >
                        Create New Project
                      </Button>
                    }
                  />
                ) : filteredProjects.length === 0 ? (
                  <EmptyState
                    icon={<Search className="h-6 w-6" />}
                    title="No matching projects"
                    description={`No projects matched "${searchQuery.trim()}". Try another search term or clear the filter.`}
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setSearchQuery('')}
                      >
                        Clear Search
                      </Button>
                    }
                  />
                ) : viewMode === 'grid' ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {filteredProjects.map((project) => (
                      <ProjectCard
                        key={project.id}
                        project={project}
                        isExportingZip={exportingProjectId === project.id}
                        onOpen={handleOpenProject}
                        onExportZip={(proj) => void handleExportProjectZip(proj)}
                        onRequestDelete={setDeleteTarget}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredProjects.map((project) => (
                      <ProjectListRow
                        key={project.id}
                        project={project}
                        isExportingZip={exportingProjectId === project.id}
                        onOpen={handleOpenProject}
                        onExportZip={(proj) => void handleExportProjectZip(proj)}
                        onRequestDelete={setDeleteTarget}
                      />
                    ))}
                  </div>
                )}

                {hasMoreProjects ? (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--cs-border)] pt-3">
                    <span className="text-xs text-[var(--cs-muted)]">
                      Showing {projects.length}
                      {totalProjectsCount !== null ? ` of ${totalProjectsCount}` : ''} projects
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isLoadingMore}
                      onClick={() => void handleLoadMoreProjects()}
                    >
                      {isLoadingMore ? 'Loading...' : 'Load more projects'}
                    </Button>
                  </div>
                ) : null}
              </section>

              {/* Shared With Me */}
              <SharedWithMeSection
                id="shared-with-me"
                state={sharedProjectsState}
                viewMode={viewMode}
                onOpenProject={handleOpenSharedProject}
                onRetry={() => void fetchSharedProjects()}
              />
            </div>

            {/* Right Column: Recent Activity */}
            <aside className="lg:col-span-4" aria-label="Activity sidebar">
              <RecentActivityPanel
                activities={activities}
                isRemoteBackend={isRemoteBackend}
                onSelectProject={(projectId) => {
                  const found = projects.find((p) => p.id === projectId);
                  if (found) handleOpenProject(found);
                }}
              />
            </aside>
          </div>
        )}
      </main>

      <footer className="relative z-10 mx-auto flex w-full max-w-7xl flex-col items-center justify-between gap-1.5 border-t border-[var(--cs-border)] px-4 py-4 text-xs text-[var(--cs-muted)] sm:flex-row sm:px-6 lg:px-8">
        <span>CodeSpacce — Developer Dashboard</span>
        <span>
          {isRemoteBackend
            ? 'Projects synced via FastAPI + PostgreSQL'
            : 'Offline browser storage mode'}
        </span>
      </footer>

      <CreateProjectModal
        open={isCreateModalOpen}
        existingProjects={projects}
        isSubmitting={isCreating}
        onClose={() => setIsCreateModalOpen(false)}
        onCreate={handleCreateProject}
      />

      <DeleteProjectModal
        project={deleteTarget}
        isDeleting={isDeleting}
        isRemoteBackend={isRemoteBackend}
        onClose={() => setDeleteTarget(null)}
        onConfirmDelete={handleConfirmDeleteProject}
      />

      <GitHubModal
        open={isGitHubModalOpen}
        onImportedProject={(importedProjectId) => {
          setIsGitHubModalOpen(false);
          navigate(`/workspace?project=${encodeURIComponent(String(importedProjectId))}`);
        }}
        onClose={() => setIsGitHubModalOpen(false)}
      />
    </div>
  );
}
