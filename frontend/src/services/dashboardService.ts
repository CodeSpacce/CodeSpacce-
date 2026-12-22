import { isApiConfigured } from '../api/client';
import type {
  CreateProjectErrors,
  CreateProjectInput,
  DashboardActivityItem,
  DashboardActivityType,
  DashboardNotification,
  DashboardProject,
  DashboardSnapshot,
} from '../types/dashboard';
import type { LanguageId } from '../types/workspace';
import { getLanguageById } from '../utils/languages';

const PROJECTS_STORAGE_KEY = 'codespacce-dashboard-projects-v1';
const ACTIVITY_STORAGE_KEY = 'codespacce-dashboard-activity-v1';
const NOTIFICATIONS_STORAGE_KEY = 'codespacce-dashboard-notifications-v1';
const VIEW_MODE_STORAGE_KEY = 'codespacce-dashboard-view-mode';

export const PROJECT_NAME_MIN_LENGTH = 2;
export const PROJECT_NAME_MAX_LENGTH = 60;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 160;

/**
 * Planned backend endpoints (inspected from backend/app/routes/projects.py):
 * - GET    /projects            -> list[ProjectResponse]
 * - POST   /projects            -> ProjectResponse { id, name, description, owner_id, created_at, updated_at }
 * - PATCH  /projects/{id}       -> ProjectResponse
 * - DELETE /projects/{id}       -> 204 No Content
 *
 * Pending integration notes:
 * - Backend requires Google OAuth JWT Bearer auth and does not yet store `languageId`,
 *   recent activity logs, or user notifications.
 * - Until auth tokens and unified project schemas are wired in a dedicated integration phase,
 *   dashboard projects, activity, and notifications operate via this separated local demo store.
 */
function createSeedProjects(now: number): DashboardProject[] {
  return [
    {
      id: 'proj-cpp-algorithms',
      name: 'Algorithms Sandbox',
      languageId: 'cpp',
      description: 'Two-sum, graph traversal, and STL practice snippets in C++.',
      fileCount: 3,
      createdAt: now - 1000 * 60 * 60 * 72,
      updatedAt: now - 1000 * 60 * 18,
      lastOpenedAt: now - 1000 * 60 * 18,
      isDemo: true,
    },
    {
      id: 'proj-py-data-lab',
      name: 'Python Automation Lab',
      languageId: 'python',
      description: 'CLI parsing utilities and algorithmic benchmarks in Python 3.12.',
      fileCount: 2,
      createdAt: now - 1000 * 60 * 60 * 96,
      updatedAt: now - 1000 * 60 * 95,
      lastOpenedAt: now - 1000 * 60 * 95,
      isDemo: true,
    },
    {
      id: 'proj-js-api-client',
      name: 'Browser Fetch Helpers',
      languageId: 'javascript',
      description: 'Lightweight ES2023 async utilities and DOM test harness.',
      fileCount: 2,
      createdAt: now - 1000 * 60 * 60 * 120,
      updatedAt: now - 1000 * 60 * 60 * 6,
      lastOpenedAt: now - 1000 * 60 * 60 * 6,
      isDemo: true,
    },
    {
      id: 'proj-html-landing',
      name: 'Landing Prototype',
      languageId: 'html',
      description: 'Responsive HTML5 layout and live iframe preview cards.',
      fileCount: 2,
      createdAt: now - 1000 * 60 * 60 * 144,
      updatedAt: now - 1000 * 60 * 60 * 28,
      lastOpenedAt: now - 1000 * 60 * 60 * 28,
      isDemo: true,
    },
  ];
}

function createSeedActivities(now: number): DashboardActivityItem[] {
  return [
    {
      id: 'act-seed-1',
      type: 'project_opened',
      projectId: 'proj-cpp-algorithms',
      projectName: 'Algorithms Sandbox',
      languageId: 'cpp',
      summary: 'Opened project in Monaco Workspace',
      timestamp: now - 1000 * 60 * 18,
      isDemo: true,
    },
    {
      id: 'act-seed-2',
      type: 'code_executed',
      projectId: 'proj-py-data-lab',
      projectName: 'Python Automation Lab',
      languageId: 'python',
      summary: 'Ran main.py in local compiler preview',
      timestamp: now - 1000 * 60 * 95,
      isDemo: true,
    },
    {
      id: 'act-seed-3',
      type: 'file_saved',
      projectId: 'proj-js-api-client',
      projectName: 'Browser Fetch Helpers',
      languageId: 'javascript',
      summary: 'Saved local changes to script.js',
      timestamp: now - 1000 * 60 * 60 * 6,
      isDemo: true,
    },
    {
      id: 'act-seed-4',
      type: 'project_created',
      projectId: 'proj-html-landing',
      projectName: 'Landing Prototype',
      languageId: 'html',
      summary: 'Initialized HTML5 project template',
      timestamp: now - 1000 * 60 * 60 * 28,
      isDemo: true,
    },
  ];
}

function createSeedNotifications(now: number): DashboardNotification[] {
  return [
    {
      id: 'dash-notif-1',
      title: 'Local Dashboard Ready',
      description: 'Create, search, and launch projects into the Monaco IDE workspace.',
      createdAt: now - 1000 * 60 * 12,
      read: false,
      isDemo: true,
    },
    {
      id: 'dash-notif-2',
      title: 'Demo Data Active',
      description: 'Projects, activity, and notifications are stored locally until backend APIs connect.',
      createdAt: now - 1000 * 60 * 60 * 2,
      read: false,
      isDemo: true,
    },
    {
      id: 'dash-notif-3',
      title: 'Monaco Editor v0.58',
      description: 'Live JS, CSS, and HTML diagnostics are active in the workspace Problems tab.',
      createdAt: now - 1000 * 60 * 60 * 24,
      read: true,
      isDemo: true,
    },
  ];
}

function readJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export function validateCreateProjectInput(
  input: CreateProjectInput,
  existingProjects: ReadonlyArray<DashboardProject>
): CreateProjectErrors {
  const errors: CreateProjectErrors = {};
  const trimmedName = input.name.trim();

  if (!trimmedName) {
    errors.name = 'Project name is required.';
  } else if (trimmedName.length < PROJECT_NAME_MIN_LENGTH) {
    errors.name = `Project name must be at least ${PROJECT_NAME_MIN_LENGTH} characters.`;
  } else if (trimmedName.length > PROJECT_NAME_MAX_LENGTH) {
    errors.name = `Project name must be ${PROJECT_NAME_MAX_LENGTH} characters or fewer.`;
  } else if (/[\\/:*?"<>|]/.test(trimmedName)) {
    errors.name = 'Project name cannot include \\ / : * ? " < > |.';
  } else if (
    existingProjects.some(
      (project) => project.name.trim().toLowerCase() === trimmedName.toLowerCase()
    )
  ) {
    errors.name = 'A project with this name already exists.';
  }

  const trimmedDesc = input.description?.trim() ?? '';
  if (trimmedDesc.length > PROJECT_DESCRIPTION_MAX_LENGTH) {
    errors.description = `Description must be ${PROJECT_DESCRIPTION_MAX_LENGTH} characters or fewer.`;
  }

  return errors;
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const diffSeconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSeconds < 45) return 'Just now';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export const dashboardService = {
  isRemoteDashboardAvailable(): boolean {
    return isApiConfigured();
  },

  loadViewMode(): 'grid' | 'list' {
    if (typeof window === 'undefined') return 'grid';
    try {
      const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      return saved === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  },

  saveViewMode(mode: 'grid' | 'list'): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  },

  async loadDashboardSnapshot(): Promise<DashboardSnapshot> {
    const now = Date.now();
    const storedProjects = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY);
    const storedActivities = readJson<DashboardActivityItem[]>(ACTIVITY_STORAGE_KEY);
    const storedNotifications = readJson<DashboardNotification[]>(NOTIFICATIONS_STORAGE_KEY);

    const projects =
      Array.isArray(storedProjects) && storedProjects.length > 0
        ? storedProjects
        : storedProjects !== null
          ? storedProjects
          : createSeedProjects(now);

    const activities = Array.isArray(storedActivities)
      ? storedActivities
      : createSeedActivities(now);

    const notifications = Array.isArray(storedNotifications)
      ? storedNotifications
      : createSeedNotifications(now);

    if (storedProjects === null) writeJson(PROJECTS_STORAGE_KEY, projects);
    if (storedActivities === null) writeJson(ACTIVITY_STORAGE_KEY, activities);
    if (storedNotifications === null) writeJson(NOTIFICATIONS_STORAGE_KEY, notifications);

    return {
      projects: [...projects].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt),
      activities: [...activities].sort((a, b) => b.timestamp - a.timestamp),
      notifications: [...notifications].sort((a, b) => b.createdAt - a.createdAt),
    };
  },

  getProjectById(projectId: string): DashboardProject | null {
    const stored = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY);
    const projects = Array.isArray(stored) ? stored : createSeedProjects(Date.now());
    return projects.find((p) => p.id === projectId) ?? null;
  },

  async createProject(input: CreateProjectInput): Promise<{
    project: DashboardProject;
    activity: DashboardActivityItem;
    notification: DashboardNotification;
  }> {
    const now = Date.now();
    const lang = getLanguageById(input.languageId);
    const slug = input.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28);

    const project: DashboardProject = {
      id: `proj-${slug || 'workspace'}-${now.toString(36)}`,
      name: input.name.trim(),
      languageId: input.languageId,
      description: input.description?.trim() || `${lang.name} workspace project (${lang.defaultCompiler})`,
      fileCount: 1,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
      isDemo: true,
    };

    const existing = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY) ?? [];
    const nextProjects = [project, ...existing];
    writeJson(PROJECTS_STORAGE_KEY, nextProjects);

    const activity = this.appendActivity({
      type: 'project_created',
      projectId: project.id,
      projectName: project.name,
      languageId: project.languageId,
      summary: `Created new ${lang.name} project`,
    });

    const notification = this.appendNotification({
      title: `Created "${project.name}"`,
      description: `${lang.name} starter project is ready to open in the IDE.`,
    });

    return { project, activity, notification };
  },

  touchProjectOpened(projectId: string, projectName?: string, languageId?: LanguageId): void {
    const now = Date.now();
    const stored = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY);
    if (!Array.isArray(stored)) return;

    let touchedProject: DashboardProject | undefined;
    const next = stored.map((proj) => {
      if (proj.id !== projectId) return proj;
      touchedProject = { ...proj, lastOpenedAt: now };
      return touchedProject;
    });

    if (touchedProject) {
      writeJson(PROJECTS_STORAGE_KEY, next);
      this.appendActivity({
        type: 'project_opened',
        projectId: touchedProject.id,
        projectName: projectName ?? touchedProject.name,
        languageId: languageId ?? touchedProject.languageId,
        summary: 'Opened project in Monaco IDE',
      });
    }
  },

  syncProjectStats(projectId: string, fileCount: number): void {
    const now = Date.now();
    const stored = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY);
    if (!Array.isArray(stored)) return;

    const next = stored.map((proj) =>
      proj.id === projectId
        ? { ...proj, fileCount: Math.max(0, fileCount), updatedAt: now }
        : proj
    );
    writeJson(PROJECTS_STORAGE_KEY, next);
  },

  deleteProject(projectId: string): {
    remaining: DashboardProject[];
    activity?: DashboardActivityItem;
  } {
    const existing = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY) ?? [];
    const target = existing.find((p) => p.id === projectId);
    const remaining = existing.filter((p) => p.id !== projectId);
    writeJson(PROJECTS_STORAGE_KEY, remaining);

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(`codespacce-project-files-${projectId}`);
        window.localStorage.removeItem(`codespacce-project-active-${projectId}`);
        window.localStorage.removeItem(`codespacce-project-tabs-${projectId}`);
      } catch {
        // Ignore storage errors
      }
    }

    const activity = target
      ? this.appendActivity({
          type: 'project_deleted',
          projectId: target.id,
          projectName: target.name,
          languageId: target.languageId,
          summary: 'Removed project from local dashboard',
        })
      : undefined;

    return { remaining, activity };
  },

  appendActivity(params: {
    type: DashboardActivityType;
    projectId?: string;
    projectName: string;
    languageId?: LanguageId;
    summary: string;
  }): DashboardActivityItem {
    const now = Date.now();
    const entry: DashboardActivityItem = {
      id: `act-${now}-${Math.random().toString(36).slice(2, 6)}`,
      type: params.type,
      projectId: params.projectId,
      projectName: params.projectName,
      languageId: params.languageId,
      summary: params.summary,
      timestamp: now,
      isDemo: true,
    };

    const current = readJson<DashboardActivityItem[]>(ACTIVITY_STORAGE_KEY) ?? [];
    const next = [entry, ...current].slice(0, 20);
    writeJson(ACTIVITY_STORAGE_KEY, next);
    return entry;
  },

  appendNotification(params: { title: string; description: string }): DashboardNotification {
    const now = Date.now();
    const entry: DashboardNotification = {
      id: `dash-notif-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title: params.title,
      description: params.description,
      createdAt: now,
      read: false,
      isDemo: true,
    };
    const current = readJson<DashboardNotification[]>(NOTIFICATIONS_STORAGE_KEY) ?? [];
    const next = [entry, ...current].slice(0, 20);
    writeJson(NOTIFICATIONS_STORAGE_KEY, next);
    return entry;
  },

  saveNotifications(notifications: DashboardNotification[]): void {
    writeJson(NOTIFICATIONS_STORAGE_KEY, notifications);
  },
};
