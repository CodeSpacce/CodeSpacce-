import {
  ApiClientError,
  apiRequest,
  apiRequestWithMeta,
  isApiConfigured,
} from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type {
  BackendProjectResponse,
  CreateProjectErrors,
  CreateProjectInput,
  DashboardActivityItem,
  DashboardActivityType,
  DashboardNotification,
  DashboardProject,
  DashboardSnapshot,
  ProjectViewMode,
  RenameProjectInput,
} from '../types/dashboard';
import type { LanguageId } from '../types/workspace';
import { detectLanguageFromFilename, getLanguageById, LANGUAGES } from '../utils/languages';

const PROJECTS_STORAGE_KEY = 'codespacce-dashboard-projects-v1';
const PROJECT_UI_META_PREFIX = 'codespacce-project-ui-meta-v2';
const ACTIVITY_STORAGE_PREFIX = 'codespacce-dashboard-activity-v2';
const NOTIFICATIONS_STORAGE_PREFIX = 'codespacce-dashboard-notifications-v2';
export const VIEW_MODE_STORAGE_KEY = 'codespacce-dashboard-view-mode';

export const PROJECT_NAME_MIN_LENGTH = 2;
export const PROJECT_NAME_MAX_LENGTH = 60;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 160;

export type { BackendProjectResponse };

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

interface ProjectUiMetadata {
  languageId?: LanguageId;
  fileCount?: number;
  lastOpenedAt?: number;
}

function resolveUserNamespace(userId?: string | number | null): string | null {
  if (!isApiConfigured()) {
    return 'demo';
  }
  if (userId === undefined || userId === null) {
    return null;
  }
  const normalized = String(userId).trim();
  return normalized ? `user-${normalized}` : null;
}

function scopedKey(prefix: string, userId?: string | number | null): string | null {
  const ns = resolveUserNamespace(userId);
  return ns ? `${prefix}:${ns}` : null;
}

function readProjectUiMetaMap(userId?: string | number | null): Record<string, ProjectUiMetadata> {
  const key = scopedKey(PROJECT_UI_META_PREFIX, userId);
  if (!key) return {};
  const parsed = readJson<unknown>(key);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }
  return parsed as Record<string, ProjectUiMetadata>;
}

function updateProjectUiMeta(
  projectId: string,
  patch: ProjectUiMetadata,
  userId?: string | number | null
): void {
  const key = scopedKey(PROJECT_UI_META_PREFIX, userId);
  if (!key) return;
  const map = readProjectUiMetaMap(userId);
  map[projectId] = { ...map[projectId], ...patch };
  writeJson(key, map);
}

function removeProjectUiMeta(projectId: string, userId?: string | number | null): void {
  const key = scopedKey(PROJECT_UI_META_PREFIX, userId);
  if (!key) return;
  const map = readProjectUiMetaMap(userId);
  if (projectId in map) {
    delete map[projectId];
    writeJson(key, map);
  }
}

function readScopedArray<T>(prefix: string, userId?: string | number | null): T[] | null {
  const key = scopedKey(prefix, userId);
  if (!key) return null;
  const parsed = readJson<unknown>(key);
  return Array.isArray(parsed) ? (parsed as T[]) : null;
}

function writeScopedArray<T>(
  prefix: string,
  value: T[],
  userId?: string | number | null
): void {
  const key = scopedKey(prefix, userId);
  if (!key) return;
  writeJson(key, value);
}

export function mapBackendProject(
  project: BackendProjectResponse,
  meta?: ProjectUiMetadata
): DashboardProject {
  const createdMs = Date.parse(project.created_at) || Date.now();
  const updatedMs = Date.parse(project.updated_at) || createdMs;
  return {
    id: String(project.id),
    name: project.name,
    languageId: meta?.languageId ?? 'python',
    description: project.description ?? undefined,
    fileCount: meta?.fileCount ?? 0,
    ownerId: project.owner_id,
    createdAt: createdMs,
    updatedAt: updatedMs,
    lastOpenedAt: meta?.lastOpenedAt ?? updatedMs,
    source: 'backend',
    isDemo: false,
  };
}

function requireAccessToken(accessToken?: string | null): string {
  if (!accessToken) {
    throw new ApiClientError({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required. Please sign in to manage projects.',
    });
  }
  return accessToken;
}

export const DEFAULT_PROJECTS_PAGE_SIZE = 50;

export const dashboardService = {
  isRemoteDashboardAvailable(accessToken?: string | null): boolean {
    return Boolean(isApiConfigured() && (accessToken === undefined || accessToken));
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

  async loadDashboardSnapshot(
    accessToken?: string | null,
    userId?: string | number | null,
    signal?: AbortSignal,
    searchQuery?: string,
    pagination?: { limit?: number; offset?: number }
  ): Promise<DashboardSnapshot> {
    if (isApiConfigured()) {
      const token = requireAccessToken(accessToken);
      if (resolveUserNamespace(userId) === null) {
        throw new ApiClientError({
          status: 401,
          code: 'UNAUTHORIZED',
          message: 'Authenticated user identity is required to load dashboard.',
        });
      }
      const limit = Math.min(200, Math.max(1, pagination?.limit ?? 50));
      const offset = Math.max(0, pagination?.offset ?? 0);
      const cleanedQuery = searchQuery?.trim();
      const projectsUrl = API_ENDPOINTS.projects.paginated({
        limit,
        offset,
        q: cleanedQuery,
      });
      const { data: remoteProjects, totalCount } = await apiRequestWithMeta<
        BackendProjectResponse[]
      >(projectsUrl, {
        method: 'GET',
        credentials: 'include',
        retryOnUnauthorized: true,
        retryTransientGet: true,
        signal,
        headers: { Authorization: `Bearer ${token}` },
      });
      const uiMetaMap = readProjectUiMetaMap(userId);
      const projects = remoteProjects.map((p) =>
        mapBackendProject(p, uiMetaMap[String(p.id)])
      );
      const storedActivities = readScopedArray<DashboardActivityItem>(ACTIVITY_STORAGE_PREFIX, userId) ?? [];
      const storedNotifications =
        readScopedArray<DashboardNotification>(NOTIFICATIONS_STORAGE_PREFIX, userId) ?? [];
      const hasMoreProjects =
        totalCount !== null
          ? offset + projects.length < totalCount
          : projects.length === limit;

      return {
        projects: [...projects].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt),
        activities: [...storedActivities].sort((a, b) => b.timestamp - a.timestamp),
        notifications: [...storedNotifications].sort((a, b) => b.createdAt - a.createdAt),
        source: 'backend',
        totalProjectsCount: totalCount,
        hasMoreProjects,
      };
    }

    const now = Date.now();
    const storedProjects = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY);
    const storedActivities = readScopedArray<DashboardActivityItem>(ACTIVITY_STORAGE_PREFIX, 'demo');
    const storedNotifications = readScopedArray<DashboardNotification>(NOTIFICATIONS_STORAGE_PREFIX, 'demo');

    const projects =
      Array.isArray(storedProjects) && storedProjects.length > 0
        ? storedProjects
        : storedProjects !== null
          ? storedProjects
          : createSeedProjects(now);

    const activities = storedActivities ?? createSeedActivities(now);
    const notifications = storedNotifications ?? createSeedNotifications(now);

    if (storedProjects === null) writeJson(PROJECTS_STORAGE_KEY, projects);
    if (storedActivities === null) writeScopedArray(ACTIVITY_STORAGE_PREFIX, activities, 'demo');
    if (storedNotifications === null) writeScopedArray(NOTIFICATIONS_STORAGE_PREFIX, notifications, 'demo');

    return {
      projects: [...projects].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt),
      activities: [...activities].sort((a, b) => b.timestamp - a.timestamp),
      notifications: [...notifications].sort((a, b) => b.createdAt - a.createdAt),
      source: 'local-demo',
    };
  },

  async listProjects(
    accessToken?: string | null,
    userId?: string | number | null,
    signal?: AbortSignal,
    searchQuery?: string
  ): Promise<DashboardProject[]> {
    if (isApiConfigured()) {
      const snapshot = await this.loadDashboardSnapshot(accessToken, userId, signal, searchQuery);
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

  async getRemoteProjectById(
    projectId: string | number,
    accessToken?: string | null,
    userId?: string | number | null,
    signal?: AbortSignal
  ): Promise<DashboardProject> {
    const token = requireAccessToken(accessToken);
    if (resolveUserNamespace(userId) === null) {
      throw new ApiClientError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Authenticated user identity is required to load project.',
      });
    }
    const project = await apiRequest<BackendProjectResponse>(
      API_ENDPOINTS.projects.byId(projectId),
      {
        method: 'GET',
        credentials: 'include',
        retryOnUnauthorized: true,
        retryTransientGet: true,
        signal,
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    const uiMetaMap = readProjectUiMetaMap(userId);
    return mapBackendProject(project, uiMetaMap[String(project.id)]);
  },

  async createProject(
    input: CreateProjectInput,
    accessToken?: string | null,
    userId?: string | number | null
  ): Promise<{
    project: DashboardProject;
    activity: DashboardActivityItem;
    notification: DashboardNotification;
  }> {
    const lang = getLanguageById(input.languageId);

    if (isApiConfigured()) {
      const token = requireAccessToken(accessToken);
      const created = await apiRequest<BackendProjectResponse>(API_ENDPOINTS.projects.create, {
        method: 'POST',
        credentials: 'include',
        retryOnUnauthorized: true,
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: input.name.trim(),
          description: input.description?.trim() || null,
        }),
      });
      const now = Date.now();
      const uiMeta: ProjectUiMetadata = {
        languageId: input.languageId,
        fileCount: 0,
        lastOpenedAt: now,
      };
      updateProjectUiMeta(String(created.id), uiMeta, userId);
      const project = mapBackendProject(created, uiMeta);

      const activity = this.appendActivity({
        type: 'project_created',
        projectId: project.id,
        projectName: project.name,
        languageId: project.languageId,
        summary: `Created new ${lang.name} project`,
        isDemo: false,
        userId,
      });

      const notification = this.appendNotification({
        title: `Created "${project.name}"`,
        description: 'Project saved to your workspace.',
        isDemo: false,
        userId,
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
      summary: `Created new ${lang.name} project`,
      isDemo: true,
    });

    const notification = this.appendNotification({
      title: `Created "${project.name}"`,
      description: `${lang.name} starter project is ready to open in the IDE.`,
      isDemo: true,
    });

    return { project, activity, notification };
  },

  async renameProject(
    projectId: string,
    input: RenameProjectInput,
    accessToken?: string | null,
    userId?: string | number | null
  ): Promise<DashboardProject> {
    if (isApiConfigured()) {
      const token = requireAccessToken(accessToken);
      const updated = await apiRequest<BackendProjectResponse>(
        API_ENDPOINTS.projects.byId(projectId),
        {
          method: 'PATCH',
          credentials: 'include',
          retryOnUnauthorized: true,
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            name: input.name.trim(),
            ...(input.description !== undefined ? { description: input.description } : {}),
          }),
        }
      );
      const uiMetaMap = readProjectUiMetaMap(userId);
      return mapBackendProject(updated, uiMetaMap[String(updated.id)]);
    }

    const stored = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY) ?? [];
    const now = Date.now();
    let updatedProject: DashboardProject | undefined;
    const next = stored.map((proj) => {
      if (proj.id !== projectId) return proj;
      updatedProject = {
        ...proj,
        name: input.name.trim(),
        ...(input.description !== undefined
          ? { description: input.description ?? undefined }
          : {}),
        updatedAt: now,
      };
      return updatedProject;
    });
    if (!updatedProject) {
      throw new Error('Project not found.');
    }
    writeJson(PROJECTS_STORAGE_KEY, next);
    return updatedProject;
  },

  touchProjectOpened(
    projectId: string,
    projectName?: string,
    languageId?: LanguageId,
    userId?: string | number | null
  ): void {
    const now = Date.now();
    if (isApiConfigured()) {
      updateProjectUiMeta(
        projectId,
        {
          lastOpenedAt: now,
          ...(languageId ? { languageId } : {}),
        },
        userId
      );
      if (projectName) {
        this.appendActivity({
          type: 'project_opened',
          projectId,
          projectName,
          languageId,
          summary: 'Opened project in Monaco IDE',
          isDemo: false,
          userId,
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
        isDemo: true,
      });
    }
  },

  syncProjectStats(
    projectId: string,
    fileCount: number,
    userId?: string | number | null
  ): void {
    const safeCount = Math.max(0, fileCount);
    if (isApiConfigured()) {
      updateProjectUiMeta(projectId, { fileCount: safeCount }, userId);
      return;
    }
    const now = Date.now();
    const stored = readJson<DashboardProject[]>(PROJECTS_STORAGE_KEY);
    if (!Array.isArray(stored)) return;

    const next = stored.map((proj) =>
      proj.id === projectId ? { ...proj, fileCount: safeCount, updatedAt: now } : proj
    );
    writeJson(PROJECTS_STORAGE_KEY, next);
  },

  async deleteProject(
    projectOrId: string | DashboardProject,
    accessToken?: string | null,
    projectMeta?: { name: string; languageId?: LanguageId },
    userId?: string | number | null
  ): Promise<{
    deletedId: string;
    remaining?: DashboardProject[];
    activity?: DashboardActivityItem;
  }> {
    const projectId = typeof projectOrId === 'string' ? projectOrId : projectOrId.id;
    const isLocalDemoProject =
      typeof projectOrId !== 'string' && projectOrId.source === 'local-demo';
    const meta =
      projectMeta ??
      (typeof projectOrId !== 'string'
        ? { name: projectOrId.name, languageId: projectOrId.languageId }
        : undefined);

    if (isApiConfigured() && !isLocalDemoProject) {
      const token = requireAccessToken(accessToken);
      await apiRequest<null>(API_ENDPOINTS.projects.byId(projectId), {
        method: 'DELETE',
        credentials: 'include',
        retryOnUnauthorized: true,
        headers: { Authorization: `Bearer ${token}` },
      });
      removeProjectUiMeta(projectId, userId);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(`codespacce-project-files-${projectId}`);
          window.localStorage.removeItem(`codespacce-project-active-${projectId}`);
          window.localStorage.removeItem(`codespacce-project-tabs-${projectId}`);
        } catch {
          // Ignore storage errors
        }
      }
      const activity = meta
        ? this.appendActivity({
            type: 'project_deleted',
            projectId,
            projectName: meta.name,
            languageId: meta.languageId,
            summary: 'Deleted project',
            isDemo: false,
            userId,
          })
        : undefined;
      return { deletedId: projectId, activity };
    }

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

    const resolvedTarget = target ?? (meta ? { id: projectId, ...meta } : undefined);
    const activity = resolvedTarget
      ? this.appendActivity({
          type: 'project_deleted',
          projectId: resolvedTarget.id,
          projectName: resolvedTarget.name,
          languageId: resolvedTarget.languageId,
          summary: 'Removed project from local dashboard',
          isDemo: true,
        })
      : undefined;

    return { deletedId: projectId, remaining, activity };
  },

  appendActivity(params: {
    type: DashboardActivityType;
    projectId?: string;
    projectName: string;
    languageId?: LanguageId;
    summary: string;
    isDemo?: boolean;
    userId?: string | number | null;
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
      isDemo: params.isDemo ?? !isApiConfigured(),
    };

    const current = readScopedArray<DashboardActivityItem>(ACTIVITY_STORAGE_PREFIX, params.userId) ?? [];
    const next = [entry, ...current].slice(0, 20);
    writeScopedArray(ACTIVITY_STORAGE_PREFIX, next, params.userId);
    return entry;
  },

  appendNotification(params: {
    title: string;
    description: string;
    isDemo?: boolean;
    userId?: string | number | null;
  }): DashboardNotification {
    const now = Date.now();
    const entry: DashboardNotification = {
      id: `dash-notif-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title: params.title,
      description: params.description,
      createdAt: now,
      read: false,
      isDemo: params.isDemo ?? !isApiConfigured(),
    };
    const current =
      readScopedArray<DashboardNotification>(NOTIFICATIONS_STORAGE_PREFIX, params.userId) ?? [];
    const next = [entry, ...current].slice(0, 20);
    writeScopedArray(NOTIFICATIONS_STORAGE_PREFIX, next, params.userId);
    return entry;
  },

  saveNotifications(
    notifications: DashboardNotification[],
    userId?: string | number | null
  ): void {
    writeScopedArray(NOTIFICATIONS_STORAGE_PREFIX, notifications, userId);
  },
};
