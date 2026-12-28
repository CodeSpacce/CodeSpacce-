import { apiRequest, isApiConfigured } from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type {
  CreateProjectErrors,
  CreateProjectInput,
  DashboardActivityItem,
  DashboardActivityType,
  DashboardNotification,
  DashboardProject,
  DashboardSnapshot,
  ProjectViewMode,
} from '../types/dashboard';
import type { LanguageId } from '../types/workspace';
import { detectLanguageFromFilename, getLanguageById, LANGUAGES } from '../utils/languages';

const PROJECTS_STORAGE_KEY = 'codespacce-dashboard-projects-v1';
const ACTIVITY_STORAGE_KEY = 'codespacce-dashboard-activity-v1';
const SESSION_ACTIVITY_KEY = 'codespacce-backend-session-activity-v1';
const NOTIFICATIONS_STORAGE_KEY = 'codespacce-dashboard-notifications-v1';
const SESSION_NOTIFICATIONS_KEY = 'codespacce-backend-session-notifications-v1';
const LAST_OPENED_STORAGE_KEY = 'codespacce-project-last-opened-v1';
const PROJECT_LANG_CACHE_KEY = 'codespacce-project-language-cache-v1';
export const VIEW_MODE_STORAGE_KEY = 'codespacce-dashboard-view-mode';

export const PROJECT_NAME_MIN_LENGTH = 2;
export const PROJECT_NAME_MAX_LENGTH = 60;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 160;

export interface BackendProjectResponse {
  id: number;
  name: string;
  description: string | null;
  owner_id: number;
  created_at: string;
  updated_at: string;
}

export interface BackendFileSummaryResponse {
  id: number;
  name: string;
  file_path: string;
  language: string;
  project_id: number;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
}

const VALID_LANGUAGE_IDS = new Set<string>(LANGUAGES.map((lang) => lang.id));

export function normalizeProjectViewMode(value: string | null | undefined): ProjectViewMode | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'grid' || normalized === 'list') {
    return normalized;
  }
  return null;
}

export function normalizeBackendLanguage(rawLanguage: string | null | undefined, fileName?: string): LanguageId {
  const normalized = rawLanguage?.trim().toLowerCase() ?? '';
  if (normalized === 'c++' || normalized === 'cpp') return 'cpp';
  if (normalized === 'js' || normalized === 'javascript' || normalized === 'node') return 'javascript';
  if (normalized === 'py' || normalized === 'python') return 'python';
  if (normalized === 'rb' || normalized === 'ruby') return 'ruby';
  if (normalized === 'golang' || normalized === 'go') return 'go';
  if (normalized === 'htm' || normalized === 'html') return 'html';
  if (VALID_LANGUAGE_IDS.has(normalized)) {
    return normalized as LanguageId;
  }
  if (fileName) {
    return detectLanguageFromFilename(fileName);
  }
  return 'cpp';
}

function parseTimestamp(isoOrMs: string | number | undefined, fallback = Date.now()): number {
  if (typeof isoOrMs === 'number' && Number.isFinite(isoOrMs)) return isoOrMs;
  if (typeof isoOrMs === 'string') {
    const parsed = Date.parse(isoOrMs);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback;
}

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
      source: 'local-demo',
      isDemo: true,
    },
    {
      id: 'proj-py-data-lab',
      name: 'Python Automation Lab',
      languageId: 'python',
      description: 'CLI parsing utilities and algorithmic benchmarks in Python.',
      fileCount: 2,
      createdAt: now - 1000 * 60 * 60 * 96,
      updatedAt: now - 1000 * 60 * 95,
      lastOpenedAt: now - 1000 * 60 * 95,
      source: 'local-demo',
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
      summary: 'Opened local preview project in Monaco Workspace',
      timestamp: now - 1000 * 60 * 18,
      isDemo: true,
    },
  ];
}

function createSeedNotifications(now: number): DashboardNotification[] {
  return [
    {
      id: 'dash-notif-1',
      title: 'Local Offline Preview',
      description: 'VITE_API_BASE_URL is not configured. Dashboard data uses browser storage.',
      createdAt: now - 1000 * 60 * 5,
      read: false,
      isDemo: true,
    },
  ];
}

function readJson<T>(key: string, storage: 'local' | 'session' = 'local'): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const store = storage === 'session' ? window.sessionStorage : window.localStorage;
    const raw = store.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson<T>(key: string, value: T, storage: 'local' | 'session' = 'local'): void {
  if (typeof window === 'undefined') return;
  try {
    const store = storage === 'session' ? window.sessionStorage : window.localStorage;
    store.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

function getLastOpenedMap(): Record<string, number> {
  return readJson<Record<string, number>>(LAST_OPENED_STORAGE_KEY) ?? {};
}

function setProjectLastOpened(projectId: string, timestamp: number): void {
  const map = getLastOpenedMap();
  map[projectId] = timestamp;
  writeJson(LAST_OPENED_STORAGE_KEY, map);
}

function getProjectLanguageCache(): Record<string, LanguageId> {
  return readJson<Record<string, LanguageId>>(PROJECT_LANG_CACHE_KEY) ?? {};
}

function setProjectLanguageCache(projectId: string, languageId: LanguageId): void {
  const map = getProjectLanguageCache();
  map[projectId] = languageId;
  writeJson(PROJECT_LANG_CACHE_KEY, map);
}

export function mapBackendProject(
  project: BackendProjectResponse,
  files: ReadonlyArray<BackendFileSummaryResponse> = [],
  preferredLanguage?: LanguageId
): DashboardProject {
  const projectKey = String(project.id);
  const createdAt = parseTimestamp(project.created_at);
  const updatedAt = parseTimestamp(project.updated_at, createdAt);
  const lastOpenedMap = getLastOpenedMap();
  const langCache = getProjectLanguageCache();

  const firstFile = files[0];
  const inferredLanguage = firstFile
    ? normalizeBackendLanguage(firstFile.language, firstFile.name)
    : preferredLanguage ?? langCache[projectKey] ?? 'cpp';

  return {
    id: projectKey,
    name: project.name,
    languageId: inferredLanguage,
    description: project.description ?? undefined,
    fileCount: files.length,
    createdAt,
    updatedAt,
    lastOpenedAt: lastOpenedMap[projectKey] ?? updatedAt,
    ownerId: project.owner_id,
    source: 'backend',
    isDemo: false,
  };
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

  loadViewMode(): ProjectViewMode {
    if (typeof window === 'undefined') return 'grid';
    try {
      const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      return normalizeProjectViewMode(saved) ?? 'grid';
    } catch {
      return 'grid';
    }
  },

  resolveInitialViewMode(search?: string | null): ProjectViewMode {
    const rawSearch =
      search !== undefined
        ? search
        : typeof window !== 'undefined'
          ? window.location.search
          : '';
    if (rawSearch) {
      try {
        const params = new URLSearchParams(rawSearch);
        const queryView = normalizeProjectViewMode(params.get('view'));
        if (queryView) return queryView;
      } catch {
        // Fall through to stored preference
      }
    }
    return this.loadViewMode();
  },

  saveViewMode(mode: ProjectViewMode): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  },

  async loadDashboardSnapshot(searchQuery?: string): Promise<DashboardSnapshot> {
    if (isApiConfigured()) {
      const cleanedQuery = searchQuery?.trim();
      const projectsUrl = cleanedQuery
        ? API_ENDPOINTS.projects.search(cleanedQuery)
        : API_ENDPOINTS.projects.list;
      const backendProjects = await apiRequest<BackendProjectResponse[]>(projectsUrl);

      const fileLists = await Promise.all(
        backendProjects.map(async (proj) => {
          try {
            return await apiRequest<BackendFileSummaryResponse[]>(
              API_ENDPOINTS.projects.files(proj.id)
            );
          } catch {
            return [];
          }
        })
      );

      const projects = backendProjects.map((proj, index) =>
        mapBackendProject(proj, fileLists[index] ?? [])
      );

      // No backend /activity or /notifications APIs exist yet: surface only real current-session events.
      const activities = readJson<DashboardActivityItem[]>(SESSION_ACTIVITY_KEY, 'session') ?? [];
      const notifications =
        readJson<DashboardNotification[]>(SESSION_NOTIFICATIONS_KEY, 'session') ?? [];

      return {
        projects: [...projects].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt),
        activities: [...activities].sort((a, b) => b.timestamp - a.timestamp),
        notifications: [...notifications].sort((a, b) => b.createdAt - a.createdAt),
        source: 'backend',
      };
    }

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
      source: 'local-demo',
    };
  },

  async listProjects(): Promise<DashboardProject[]> {
    if (isApiConfigured()) {
      const snapshot = await this.loadDashboardSnapshot();
      return snapshot.projects;
    }
    const stored = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY);
    return Array.isArray(stored) ? stored : createSeedProjects(Date.now());
  },

  getLocalProjectById(projectId: string): DashboardProject | null {
    const stored = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY);
    const projects = Array.isArray(stored) ? stored : [];
    return projects.find((p) => p.id === projectId) ?? null;
  },

  getProjectById(projectId: string): DashboardProject | null {
    if (isApiConfigured()) {
      return null;
    }
    return this.getLocalProjectById(projectId);
  },

  async createProject(input: CreateProjectInput): Promise<{
    project: DashboardProject;
    activity: DashboardActivityItem;
    notification: DashboardNotification;
  }> {
    const lang = getLanguageById(input.languageId);

    if (isApiConfigured()) {
      const created = await apiRequest<BackendProjectResponse>(API_ENDPOINTS.projects.create, {
        method: 'POST',
        body: JSON.stringify({
          name: input.name.trim(),
          description: input.description?.trim() || `${lang.name} workspace project`,
        }),
      });

      const starterFile = await apiRequest<BackendFileSummaryResponse>(
        API_ENDPOINTS.projects.files(created.id),
        {
          method: 'POST',
          body: JSON.stringify({
            name: lang.defaultFileName,
            file_path: lang.defaultFileName,
            language: lang.id,
            content: lang.starterCode,
          }),
        }
      ).catch(() => null);

      setProjectLanguageCache(String(created.id), lang.id);
      const project = mapBackendProject(created, starterFile ? [starterFile] : [], lang.id);
      setProjectLastOpened(project.id, project.createdAt);

      const activity = this.appendActivity({
        type: 'project_created',
        projectId: project.id,
        projectName: project.name,
        languageId: project.languageId,
        summary: `Created ${lang.name} project on backend`,
      });

      const notification = this.appendNotification({
        title: `Created "${project.name}"`,
        description: `${lang.name} project saved to PostgreSQL with ${lang.defaultFileName}.`,
      });

      return { project, activity, notification };
    }

    const now = Date.now();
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
      source: 'local-demo',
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
      summary: `Created new ${lang.name} project locally`,
    });

    const notification = this.appendNotification({
      title: `Created "${project.name}"`,
      description: `${lang.name} starter project is ready to open in the IDE.`,
    });

    return { project, activity, notification };
  },

  touchProjectOpened(projectId: string, projectName?: string, languageId?: LanguageId): void {
    const now = Date.now();
    setProjectLastOpened(projectId, now);

    if (isApiConfigured()) {
      if (projectName) {
        this.appendActivity({
          type: 'project_opened',
          projectId,
          projectName,
          languageId,
          summary: 'Opened project in Monaco Workspace',
        });
      }
      return;
    }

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
    if (isApiConfigured()) return;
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

  async deleteProject(project: DashboardProject): Promise<{
    deletedId: string;
    activity: DashboardActivityItem;
  }> {
    if (isApiConfigured() && project.source !== 'local-demo') {
      await apiRequest<void>(API_ENDPOINTS.projects.byId(project.id), {
        method: 'DELETE',
      });
    } else {
      const existing = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY) ?? [];
      const remaining = existing.filter((p) => p.id !== project.id);
      writeJson(PROJECTS_STORAGE_KEY, remaining);

      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(`codespacce-project-files-${project.id}`);
          window.localStorage.removeItem(`codespacce-project-active-${project.id}`);
          window.localStorage.removeItem(`codespacce-project-tabs-${project.id}`);
        } catch {
          // Ignore storage errors
        }
      }
    }

    const activity = this.appendActivity({
      type: 'project_deleted',
      projectId: project.id,
      projectName: project.name,
      languageId: project.languageId,
      summary: isApiConfigured()
        ? 'Deleted project from backend storage'
        : 'Removed project from local dashboard',
    });

    return { deletedId: project.id, activity };
  },

  appendActivity(params: {
    type: DashboardActivityType;
    projectId?: string;
    projectName: string;
    languageId?: LanguageId;
    summary: string;
  }): DashboardActivityItem {
    const backendMode = isApiConfigured();
    const now = Date.now();
    const entry: DashboardActivityItem = {
      id: `act-${now}-${Math.random().toString(36).slice(2, 6)}`,
      type: params.type,
      projectId: params.projectId,
      projectName: params.projectName,
      languageId: params.languageId,
      summary: params.summary,
      timestamp: now,
      isDemo: !backendMode,
    };

    const key = backendMode ? SESSION_ACTIVITY_KEY : ACTIVITY_STORAGE_KEY;
    const storage = backendMode ? 'session' : 'local';
    const current = readJson<DashboardActivityItem[]>(key, storage) ?? [];
    const next = [entry, ...current].slice(0, 20);
    writeJson(key, next, storage);
    return entry;
  },

  appendNotification(params: { title: string; description: string }): DashboardNotification {
    const backendMode = isApiConfigured();
    const now = Date.now();
    const entry: DashboardNotification = {
      id: `dash-notif-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title: params.title,
      description: params.description,
      createdAt: now,
      read: false,
      isDemo: !backendMode,
    };

    const key = backendMode ? SESSION_NOTIFICATIONS_KEY : NOTIFICATIONS_STORAGE_KEY;
    const storage = backendMode ? 'session' : 'local';
    const current = readJson<DashboardNotification[]>(key, storage) ?? [];
    const next = [entry, ...current].slice(0, 20);
    writeJson(key, next, storage);
    return entry;
  },

  saveNotifications(notifications: DashboardNotification[]): void {
    const backendMode = isApiConfigured();
    writeJson(
      backendMode ? SESSION_NOTIFICATIONS_KEY : NOTIFICATIONS_STORAGE_KEY,
      notifications,
      backendMode ? 'session' : 'local'
    );
  },
};
