import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendProjectResponse } from '../../types/dashboard';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mockAuthState = vi.hoisted(() => ({
  user: {
    id: 7,
    fullName: 'Alice Dev',
    email: 'alice@example.com',
    source: 'backend',
  } as { id: number; fullName: string; email: string; github?: string; source: string } | null,
  accessToken: 'token-user-7' as string | null,
  isAuthInitializing: false,
  logout: vi.fn(),
}));

const mockNotify = vi.hoisted(() => vi.fn());

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../../hooks/useTheme', () => ({
  useTheme: () => ({ theme: 'light', toggleTheme: vi.fn(), setTheme: vi.fn() }),
}));

vi.mock('../../components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../components/ui')>('../../components/ui');
  return {
    ...actual,
    useToast: () => ({ notify: mockNotify }),
  };
});

import Dashboard from '../Dashboard';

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

function renderDashboard() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/login" element={<div>Login Page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Dashboard page integration', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    window.localStorage.clear();
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    mockNotify.mockReset();
    mockAuthState.user = {
      id: 7,
      fullName: 'Alice Dev',
      email: 'alice@example.com',
      source: 'backend',
    };
    mockAuthState.accessToken = 'token-user-7';
    mockAuthState.isAuthInitializing = false;
    mockAuthState.logout.mockReset();
    mockAuthState.logout.mockResolvedValue({ ok: true, backendRevoked: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  describe('A. Backend project loading', () => {
    it('shows loading spinner then renders backend projects without demo seed fallback on failure', async () => {
      const deferred = createDeferred<Response>();
      fetchMock.mockReturnValueOnce(deferred.promise);

      renderDashboard();
      expect(screen.getByText('Loading dashboard projects')).toBeInTheDocument();

      await act(async () => {
        deferred.resolve(
          jsonResponse([makeBackendProject(101, 'Backend API Lab', 7, 'FastAPI project')], 200)
        );
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByText('Your Projects (1)')).toBeInTheDocument();
      });
      expect(screen.getAllByText('Backend API Lab').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('Algorithms Sandbox')).not.toBeInTheDocument();
    });

    it('renders loadError and never falls back to demo projects when backend loading fails', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'PostgreSQL offline' }, 503));

      renderDashboard();

      await waitFor(() => {
        expect(screen.getByText('Unable to load dashboard')).toBeInTheDocument();
      });
      expect(screen.getByText('PostgreSQL offline')).toBeInTheDocument();
      expect(screen.queryByText('Algorithms Sandbox')).not.toBeInTheDocument();
    });

    it('shows sign-in error state when unauthenticated or missing user id in backend mode', async () => {
      mockAuthState.user = null;
      mockAuthState.accessToken = null;

      renderDashboard();

      await waitFor(() => {
        expect(screen.getByText('Unable to load dashboard')).toBeInTheDocument();
      });
      expect(screen.getByText('Sign in to load your backend projects.')).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('B. Project operations', () => {
    it('creates and deletes projects only after backend confirmation and preserves state on failure', async () => {
      const user = userEvent.setup();
      fetchMock.mockResolvedValueOnce(
        jsonResponse([makeBackendProject(1, 'Initial App', 7)], 200)
      );

      renderDashboard();
      await waitFor(() => expect(screen.getByText('Your Projects (1)')).toBeInTheDocument());

      // Failed create must not insert a fake project
      fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Quota exceeded' }, 400));
      await user.click(screen.getAllByRole('button', { name: 'New Project' })[0]);
      await user.type(screen.getByLabelText('Project Name'), 'Failed Proj');
      await user.click(screen.getByRole('button', { name: 'Create Project' }));

      await waitFor(() => {
        expect(mockNotify).toHaveBeenCalledTimes(1);
        expect(mockNotify).toHaveBeenCalledWith(
          expect.objectContaining({ variant: 'error', title: 'Create Failed', message: 'Quota exceeded' })
        );
      });
      expect(screen.getByRole('dialog', { name: 'Create New Project' })).toBeInTheDocument();
      expect(screen.queryByText('Failed Proj')).not.toBeInTheDocument();
      expect(screen.getByText('Your Projects (1)')).toBeInTheDocument();

      // Successful create updates UI
      fetchMock.mockResolvedValueOnce(
        jsonResponse(makeBackendProject(2, 'Created Proj', 7), 201)
      );
      await user.click(screen.getByRole('button', { name: 'Create Project' }));
      await waitFor(() => expect(screen.getByText('Your Projects (2)')).toBeInTheDocument());
      expect(screen.getAllByText('Created Proj').length).toBeGreaterThanOrEqual(1);

      // Failed delete preserves existing project
      fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Forbidden' }, 403));
      await user.click(screen.getByRole('button', { name: 'Delete Created Proj' }));
      await user.click(screen.getByRole('button', { name: 'Delete Project' }));

      await waitFor(() => {
        expect(mockNotify).toHaveBeenCalledWith(
          expect.objectContaining({ variant: 'error', title: 'Delete Failed', message: 'Forbidden' })
        );
      });
      expect(screen.getByText('Your Projects (2)')).toBeInTheDocument();

      // Successful delete removes project
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
      await user.click(screen.getByRole('button', { name: 'Delete Created Proj' }));
      await user.click(screen.getByRole('button', { name: 'Delete Project' }));

      await waitFor(() => expect(screen.getByText('Your Projects (1)')).toBeInTheDocument());
      expect(
        within(screen.getByLabelText('All projects')).queryByText('Created Proj')
      ).not.toBeInTheDocument();
    });
  });

  describe('C. User isolation', () => {
    it('discards stale loadDashboardSnapshot response after account switch, aborts old signal, and isolates activity/notifications', async () => {
      const deferredUser1 = createDeferred<Response>();
      const signals: AbortSignal[] = [];
      fetchMock.mockImplementationOnce((_input, init) => {
        if (init?.signal) signals.push(init.signal);
        return deferredUser1.promise;
      });

      window.localStorage.setItem(
        'codespacce-dashboard-activity-v2:user-7',
        JSON.stringify([
          {
            id: 'a7',
            type: 'project_opened',
            projectId: '1',
            projectName: 'User 7 Secret Activity',
            languageId: 'python',
            summary: 'Opened',
            timestamp: 1000,
            isDemo: false,
          },
        ])
      );

      const { rerender } = renderDashboard();

      // Switch to User 8 before User 7's snapshot resolves
      mockAuthState.user = {
        id: 8,
        fullName: 'Bob Dev',
        email: 'bob@example.com',
        source: 'backend',
      };
      mockAuthState.accessToken = 'token-user-8';
      fetchMock.mockResolvedValueOnce(
        jsonResponse([makeBackendProject(80, 'User 8 Project', 8)], 200)
      );

      rerender(
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/login" element={<div>Login Page</div>} />
          </Routes>
        </MemoryRouter>
      );

      expect(signals[0]?.aborted).toBe(true);

      await waitFor(() => {
        expect(screen.getAllByText('User 8 Project').length).toBeGreaterThanOrEqual(1);
      });

      // Resolve User 7's stale response late -> must be ignored
      await act(async () => {
        deferredUser1.resolve(
          jsonResponse([makeBackendProject(70, 'User 7 Stale Project', 7)], 200)
        );
        await Promise.resolve();
      });

      expect(screen.queryByText('User 7 Stale Project')).not.toBeInTheDocument();
      expect(screen.queryByText('User 7 Secret Activity')).not.toBeInTheDocument();
    });
  });

  describe('D. Logout', () => {
    it('clears projects, activities, and notifications on handleExitSession and navigates to /login', async () => {
      const user = userEvent.setup();
      window.localStorage.setItem(
        'codespacce-dashboard-activity-v2:user-7',
        JSON.stringify([
          {
            id: 'a7',
            type: 'project_opened',
            projectId: '1',
            projectName: 'Secret Activity',
            languageId: 'python',
            summary: 'Opened',
            timestamp: 1000,
            isDemo: false,
          },
        ])
      );
      fetchMock.mockResolvedValueOnce(
        jsonResponse([makeBackendProject(1, 'Private Project', 7)], 200)
      );

      renderDashboard();
      await waitFor(() => {
        expect(screen.getAllByText('Private Project').length).toBeGreaterThanOrEqual(1);
      });
      expect(within(screen.getByLabelText('Recent project activity')).getByText('Secret Activity')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'User profile menu' }));
      await user.click(screen.getByRole('menuitem', { name: 'Exit Local Session' }));

      await waitFor(() => {
        expect(screen.getByText('Login Page')).toBeInTheDocument();
      });
      expect(mockAuthState.logout).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Private Project')).not.toBeInTheDocument();
      expect(screen.queryByText('Secret Activity')).not.toBeInTheDocument();
    });
  });
});
