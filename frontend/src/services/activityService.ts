import { ApiClientError, apiRequest, isApiConfigured } from '../api/client';
import type { DashboardActivityItem, DashboardActivityType, DashboardProject } from '../types/dashboard';
import { dashboardService } from './dashboardService';

export const ACTIVITY_ENDPOINT = '/activity';
export const ACHIEVEMENTS_ENDPOINT = '/achievements';

export type FeatureBackendStatus =
  | 'local-preview'
  | 'backend-ready'
  | 'backend-unavailable'
  | 'unauthorized'
  | 'error';

export interface ActivityFeedResult {
  items: DashboardActivityItem[];
  projectsCount: number;
  backendStatus: FeatureBackendStatus;
  statusNote: string;
  errorMessage: string | null;
  canRetry: boolean;
}

export interface AchievementItem {
  id: string;
  title: string;
  description: string;
  category: 'projects' | 'coding' | 'execution' | 'consistency';
  current: number;
  target: number;
  unlocked: boolean;
  unlockedAt?: number;
}

export interface AchievementsFeedResult {
  items: AchievementItem[];
  summary: {
    unlockedCount: number;
    totalCount: number;
    trackedProjectsCount: number;
    recordedEventsCount: number;
  };
  backendStatus: FeatureBackendStatus;
  statusNote: string;
  errorMessage: string | null;
  canRetry: boolean;
}

function classifyBackendProbeError(error: unknown): {
  status: FeatureBackendStatus;
  message: string;
  isUnavailable: boolean;
} {
  if (error instanceof ApiClientError) {
    if (error.status === 404 || error.status === 501) {
      return {
        status: 'backend-unavailable',
        message: `Backend endpoint responded HTTP ${error.status} (not mounted yet).`,
        isUnavailable: true,
      };
    }
    if (error.status === 401 || error.status === 403) {
      return {
        status: 'unauthorized',
        message: error.message || 'Authentication required to load remote history.',
        isUnavailable: false,
      };
    }
    return {
      status: 'error',
      message: error.message || `Request failed with HTTP ${error.status}.`,
      isUnavailable: false,
    };
  }

  return {
    status: 'error',
    message: error instanceof Error ? error.message : 'Unable to reach backend service.',
    isUnavailable: false,
  };
}

function normalizeRemoteActivityItems(payload: unknown): DashboardActivityItem[] | null {
  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown }).items)
      ? (payload as { items: unknown[] }).items
      : null;

  if (!rawList) return null;

  const validTypes = new Set<DashboardActivityType>([
    'project_created',
    'project_opened',
    'file_saved',
    'code_executed',
    'project_deleted',
  ]);

  const normalized: DashboardActivityItem[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const rawType = typeof record.type === 'string' ? record.type : 'file_saved';
    const type: DashboardActivityType = validTypes.has(rawType as DashboardActivityType)
      ? (rawType as DashboardActivityType)
      : 'file_saved';
    const summary = typeof record.summary === 'string' ? record.summary.trim() : '';
    const projectName =
      typeof record.project_name === 'string'
        ? record.project_name
        : typeof record.projectName === 'string'
          ? record.projectName
          : 'Workspace Project';
    if (!summary) continue;

    const rawTime = record.timestamp ?? record.created_at ?? record.createdAt;
    const parsedTime =
      typeof rawTime === 'number'
        ? rawTime
        : typeof rawTime === 'string'
          ? Date.parse(rawTime)
          : NaN;

    normalized.push({
      id: String(record.id ?? `remote-act-${normalized.length + 1}`),
      type,
      projectId:
        record.project_id !== undefined && record.project_id !== null
          ? String(record.project_id)
          : typeof record.projectId === 'string'
            ? record.projectId
            : undefined,
      projectName,
      summary,
      timestamp: Number.isFinite(parsedTime) ? parsedTime : Date.now(),
      isDemo: false,
    });
  }

  return normalized.sort((a, b) => b.timestamp - a.timestamp);
}

function normalizeRemoteAchievements(payload: unknown): AchievementItem[] | null {
  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown }).items)
      ? (payload as { items: unknown[] }).items
      : null;

  if (!rawList) return null;

  const normalized: AchievementItem[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id : String(record.key ?? '');
    const title = typeof record.title === 'string' ? record.title.trim() : '';
    const description = typeof record.description === 'string' ? record.description.trim() : '';
    if (!id || !title) continue;

    const current = Math.max(0, Number(record.current ?? record.progress ?? 0) || 0);
    const target = Math.max(1, Number(record.target ?? 1) || 1);
    const unlocked = Boolean(record.unlocked ?? current >= target);

    normalized.push({
      id,
      title,
      description: description || 'Workspace milestone tracked by backend API.',
      category:
        record.category === 'projects' ||
        record.category === 'coding' ||
        record.category === 'execution' ||
        record.category === 'consistency'
          ? record.category
          : 'coding',
      current,
      target,
      unlocked,
    });
  }

  return normalized;
}

/**
 * Computes honest developer milestones strictly from observed projects and workspace events.
 * Never pre-unlocks fake achievements when real counts are zero.
 */
export function deriveAchievementsFromTelemetry(
  projects: ReadonlyArray<DashboardProject>,
  activities: ReadonlyArray<DashboardActivityItem>
): AchievementItem[] {
  const uniqueLanguages = new Set(projects.map((p) => p.languageId));
  for (const act of activities) {
    if (act.languageId) uniqueLanguages.add(act.languageId);
  }

  const fileSavedCount = activities.filter((a) => a.type === 'file_saved').length;
  const codeExecutedCount = activities.filter((a) => a.type === 'code_executed').length;
  const totalEventsCount = activities.length;

  const definitions: Array<Omit<AchievementItem, 'unlocked'>> = [
    {
      id: 'workspace-starter',
      title: 'Workspace Starter',
      description: 'Create or track at least 1 coding project in your dashboard.',
      category: 'projects',
      current: Math.min(projects.length, 1),
      target: 1,
    },
    {
      id: 'first-execution',
      title: 'First Execution',
      description: 'Compile or execute code inside the CodeSpacce workspace.',
      category: 'execution',
      current: Math.min(codeExecutedCount, 1),
      target: 1,
    },
    {
      id: 'persistent-crafter',
      title: 'Persistent Crafter',
      description: 'Save file edits 3 times during your workspace session.',
      category: 'coding',
      current: Math.min(fileSavedCount, 3),
      target: 3,
    },
    {
      id: 'polyglot-builder',
      title: 'Polyglot Builder',
      description: 'Create projects or run files across 3 distinct languages.',
      category: 'coding',
      current: Math.min(uniqueLanguages.size, 3),
      target: 3,
    },
    {
      id: 'project-architect',
      title: 'Project Architect',
      description: 'Maintain 3 active projects in your CodeSpacce workspace.',
      category: 'projects',
      current: Math.min(projects.length, 3),
      target: 3,
    },
    {
      id: 'session-momentum',
      title: 'Session Momentum',
      description: 'Record 5 coding, save, or project actions in your timeline.',
      category: 'consistency',
      current: Math.min(totalEventsCount, 5),
      target: 5,
    },
  ];

  return definitions.map((item) => ({
    ...item,
    unlocked: item.current >= item.target,
  }));
}

export const activityService = {
  async loadActivityFeed(
    accessToken?: string | null,
    userId?: string | number | null
  ): Promise<ActivityFeedResult> {
    const snapshot = await dashboardService.loadDashboardSnapshot(accessToken, userId);

    if (!isApiConfigured()) {
      return {
        items: snapshot.activities,
        projectsCount: snapshot.projects.length,
        backendStatus: 'local-preview',
        statusNote: 'Local preview mode — showing recorded browser workspace activity.',
        errorMessage: null,
        canRetry: false,
      };
    }

    try {
      const payload = await apiRequest<unknown>(ACTIVITY_ENDPOINT, {
        method: 'GET',
        credentials: 'include',
        retryOnUnauthorized: true,
        retryTransientGet: true,
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      });
      const remoteItems = normalizeRemoteActivityItems(payload);
      if (remoteItems !== null) {
        return {
          items: remoteItems,
          projectsCount: snapshot.projects.length,
          backendStatus: 'backend-ready',
          statusNote: 'Synced with backend /activity endpoint.',
          errorMessage: null,
          canRetry: false,
        };
      }

      return {
        items: snapshot.activities,
        projectsCount: snapshot.projects.length,
        backendStatus: 'error',
        statusNote: 'Received an unexpected payload from /activity.',
        errorMessage: 'Invalid response format from /activity endpoint.',
        canRetry: true,
      };
    } catch (error) {
      const classified = classifyBackendProbeError(error);
      if (classified.isUnavailable) {
        return {
          items: snapshot.activities,
          projectsCount: snapshot.projects.length,
          backendStatus: 'backend-unavailable',
          statusNote:
            'Backend /activity history API is not mounted yet. Showing real actions recorded in this browser session.',
          errorMessage: null,
          canRetry: true,
        };
      }

      return {
        items: snapshot.activities,
        projectsCount: snapshot.projects.length,
        backendStatus: classified.status,
        statusNote: classified.message,
        errorMessage: classified.message,
        canRetry: true,
      };
    }
  },

  async loadAchievementsFeed(
    accessToken?: string | null,
    userId?: string | number | null
  ): Promise<AchievementsFeedResult> {
    const snapshot = await dashboardService.loadDashboardSnapshot(accessToken, userId);
    const computed = deriveAchievementsFromTelemetry(snapshot.projects, snapshot.activities);
    const buildSummary = (items: AchievementItem[]) => ({
      unlockedCount: items.filter((item) => item.unlocked).length,
      totalCount: items.length,
      trackedProjectsCount: snapshot.projects.length,
      recordedEventsCount: snapshot.activities.length,
    });

    if (!isApiConfigured()) {
      return {
        items: computed,
        summary: buildSummary(computed),
        backendStatus: 'local-preview',
        statusNote: 'Local preview mode — milestones computed strictly from your workspace projects and actions.',
        errorMessage: null,
        canRetry: false,
      };
    }

    try {
      const payload = await apiRequest<unknown>(ACHIEVEMENTS_ENDPOINT, {
        method: 'GET',
        credentials: 'include',
        retryOnUnauthorized: true,
        retryTransientGet: true,
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      });
      const remoteItems = normalizeRemoteAchievements(payload);
      if (remoteItems !== null) {
        return {
          items: remoteItems,
          summary: buildSummary(remoteItems),
          backendStatus: 'backend-ready',
          statusNote: 'Synced with backend /achievements endpoint.',
          errorMessage: null,
          canRetry: false,
        };
      }

      return {
        items: computed,
        summary: buildSummary(computed),
        backendStatus: 'error',
        statusNote: 'Received an unexpected payload from /achievements.',
        errorMessage: 'Invalid response format from /achievements endpoint.',
        canRetry: true,
      };
    } catch (error) {
      const classified = classifyBackendProbeError(error);
      if (classified.isUnavailable) {
        return {
          items: computed,
          summary: buildSummary(computed),
          backendStatus: 'backend-unavailable',
          statusNote:
            'Backend /achievements persistence API is not mounted yet. Milestones below reflect only your real projects and current session telemetry.',
          errorMessage: null,
          canRetry: true,
        };
      }

      return {
        items: computed,
        summary: buildSummary(computed),
        backendStatus: classified.status,
        statusNote: classified.message,
        errorMessage: classified.message,
        canRetry: true,
      };
    }
  },
};
