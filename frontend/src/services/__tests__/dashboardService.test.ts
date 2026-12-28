import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, registerAuthSessionBridge } from '../../api/client';
import type { BackendProjectResponse } from '../../types/dashboard';
import { dashboardService } from '../dashboardService';

function jsonResponse(body: unknown, status: number): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: body === null ? {} : { 'Content-Type': 'application/json' },
  });
}

function makeBackendProject(
  id: number,
  name: string,
  ownerId = 7,
  description: string | null = null
): BackendProjectResponse {
  return {
    id,
    name,
    description,
    owner_id: ownerId,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
  };
}

describe('dashboardService', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    window.localStorage.clear();
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    registerAuthSessionBridge(null);
  });

  afterEach(() => {
    registerAuthSessionBridge(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  describe('A. Backend authentication requirements', () => {
    it('throws 401 when accessToken or userId is missing and never returns demo seed projects', async () => {
      await expect(dashboardService.loadDashboardSnapshot(null, 7)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });
      await expect(dashboardService.loadDashboardSnapshot('tok-7', null)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });
      await expect(dashboardService.getRemoteProjectById(10, 'tok-7', null)).rejects.toMatchObject({
        status: 401,
        code: 'UNAUTHORIZED',
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(dashboardService.getProjectById('proj-cpp-algorithms')).toBeNull();
    });

    it('propagates backend errors without falling back to demo projects', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Database unavailable' }, 503));

      await expect(dashboardService.loadDashboardSnapshot('tok-7', 7)).rejects.toMatchObject({
        status: 503,
        code: 'SERVER_ERROR',
        message: 'Database unavailable',
      });
    });
  });

  describe('B. User isolation', () => {
    it('isolates v2 UI metadata, activities, and notifications per user and ignores legacy v1 keys', async () => {
      // Seed legacy global v1 keys and User A scoped v2 data
      window.localStorage.setItem(
        'codespacce-dashboard-projects-v1',
        JSON.stringify([{ id: 'legacy', name: 'Legacy Global Project' }])
      );
      window.localStorage.setItem(
        'codespacce-project-ui-meta-v2:user-1',
        JSON.stringify({ '10': { languageId: 'cpp', fileCount: 5, lastOpenedAt: 999_000 } })
      );
      window.localStorage.setItem(
        'codespacce-dashboard-activity-v2:user-1',
        JSON.stringify([
          {
            id: 'a1',
            type: 'project_opened',
            projectId: '10',
            projectName: 'User 1 Secret',
            languageId: 'cpp',
            summary: 'Opened',
            timestamp: 1000,
            isDemo: false,
          },
        ])
      );
      window.localStorage.setItem(
        'codespacce-dashboard-notifications-v2:user-1',
        JSON.stringify([
          {
            id: 'n1',
            title: 'User 1 Notification',
            description: 'Private',
            createdAt: 1000,
            read: false,
            isDemo: false,
          },
        ])
      );

      // Load for User 2 -> must not see User 1's metadata, activity, notifications, or legacy v1 data
      fetchMock.mockResolvedValueOnce(jsonResponse([makeBackendProject(10, 'Shared ID', 2)], 200));
      const snap2 = await dashboardService.loadDashboardSnapshot('tok-2', 2);

      expect(snap2.projects).toHaveLength(1);
      expect(snap2.projects[0].name).toBe('Shared ID');
      expect(snap2.projects[0].languageId).toBe('python'); // default, not User 1's 'cpp'
      expect(snap2.projects[0].fileCount).toBe(0); // not User 1's 5
      expect(snap2.activities).toEqual([]);
      expect(snap2.notifications).toEqual([]);

      // Load for User 1 -> sees User 1's scoped v2 metadata
      fetchMock.mockResolvedValueOnce(jsonResponse([makeBackendProject(10, 'User 1 Proj', 1)], 200));
      const snap1 = await dashboardService.loadDashboardSnapshot('tok-1', 1);
      expect(snap1.projects[0].languageId).toBe('cpp');
      expect(snap1.projects[0].fileCount).toBe(5);
      expect(snap1.activities[0].projectName).toBe('User 1 Secret');
      expect(snap1.notifications[0].title).toBe('User 1 Notification');
    });
  });

  describe('C. Backend project operations', () => {
    it('executes createProject, getRemoteProjectById, renameProject, and deleteProject with retryOnUnauthorized', async () => {
      const refreshAccessToken = vi.fn(async () => 'fresh-tok');
      registerAuthSessionBridge({ refreshAccessToken, getSessionEpoch: () => 1 });

      // createProject: 401 -> refresh -> 201
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ detail: 'Expired' }, 401))
        .mockResolvedValueOnce(jsonResponse(makeBackendProject(101, 'Alpha', 7, 'Desc'), 201));

      const created = await dashboardService.createProject(
        { name: '  Alpha  ', languageId: 'go', description: '  Desc  ' },
        'stale-tok',
        7
      );
      expect(created.project.id).toBe('101');
      expect(created.project.languageId).toBe('go');
      expect(refreshAccessToken).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:8000/projects',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          body: JSON.stringify({ name: 'Alpha', description: 'Desc' }),
        })
      );

      // getRemoteProjectById: GET /projects/101
      fetchMock.mockResolvedValueOnce(jsonResponse(makeBackendProject(101, 'Alpha', 7), 200));
      const fetched = await dashboardService.getRemoteProjectById('101', 'fresh-tok', 7);
      expect(fetched.id).toBe('101');
      expect(fetched.languageId).toBe('go');

      // renameProject: PATCH /projects/101
      fetchMock.mockResolvedValueOnce(jsonResponse(makeBackendProject(101, 'Beta', 7), 200));
      const renamed = await dashboardService.renameProject('101', { name: '  Beta  ' }, 'fresh-tok', 7);
      expect(renamed.name).toBe('Beta');
      expect(fetchMock).toHaveBeenLastCalledWith(
        'http://localhost:8000/projects/101',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ name: 'Beta' }),
        })
      );

      // deleteProject: DELETE /projects/101 (204)
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
      await dashboardService.deleteProject('101', 'fresh-tok', { name: 'Beta', languageId: 'go' }, 7);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'http://localhost:8000/projects/101',
        expect.objectContaining({ method: 'DELETE' })
      );
    });

    it('propagates backend errors without mutating demo storage', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Forbidden' }, 403));

      await expect(
        dashboardService.renameProject('101', { name: 'Nope' }, 'tok-7', 7)
      ).rejects.toBeInstanceOf(ApiClientError);

      expect(window.localStorage.getItem('codespacce-dashboard-projects-v1')).toBeNull();
    });
  });

  describe('D. Demo mode', () => {
    it('loads seed projects and supports local create/rename/delete when API is unconfigured', async () => {
      vi.stubEnv('VITE_API_BASE_URL', '');

      const snap = await dashboardService.loadDashboardSnapshot();
      expect(snap.projects.length).toBeGreaterThan(0);
      expect(snap.projects.every((p) => p.isDemo)).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();

      const { project } = await dashboardService.createProject({
        name: 'Local Demo',
        languageId: 'python',
      });
      expect(project.isDemo).toBe(true);

      const renamed = await dashboardService.renameProject(project.id, { name: 'Local Renamed' });
      expect(renamed.name).toBe('Local Renamed');

      const { remaining } = await dashboardService.deleteProject(project.id);
      expect(remaining?.some((p) => p.id === project.id)).toBe(false);
    });
  });
});
