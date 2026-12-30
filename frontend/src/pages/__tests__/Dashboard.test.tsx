import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers:
      body === null
        ? extraHeaders
        : { 'Content-Type': 'application/json', ...extraHeaders },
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
      await user.click(screen.getByRole('menuitem', { name: 'Sign Out' }));

      await waitFor(() => {
        expect(screen.getByText('Login Page')).toBeInTheDocument();
      });
      expect(mockAuthState.logout).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Private Project')).not.toBeInTheDocument();
      expect(screen.queryByText('Secret Activity')).not.toBeInTheDocument();
    });
  });

  describe('E. Debounced server-side search and pagination', () => {
    it('debounces search by 250ms, resets offset, forwards q on Load More, and clears immediately', async () => {
      vi.useFakeTimers();
      try {
        const requestedProjectUrls: string[] = [];
        fetchMock.mockImplementation(async (input) => {
          const url = new URL(String(input), 'http://localhost');
          if (url.pathname === '/projects/shared') {
            return jsonResponse([], 200);
          }
          if (url.pathname === '/projects') {
            requestedProjectUrls.push(`${url.pathname}${url.search}`);
            const q = url.searchParams.get('q');
            const offset = Number(url.searchParams.get('offset') ?? '0');

            if (q === 'alpha' && offset === 0) {
              return jsonResponse(
                [makeBackendProject(51, 'Alpha Beyond 50', 7)],
                200,
                { 'X-Total-Count': '2' }
              );
            }
            if (q === 'alpha' && offset === 1) {
              return jsonResponse(
                [makeBackendProject(52, 'Alpha Page Two', 7)],
                200,
                { 'X-Total-Count': '2' }
              );
            }
            return jsonResponse([makeBackendProject(1, 'Initial Project', 7)], 200, {
              'X-Total-Count': '1',
            });
          }
          return jsonResponse({}, 404);
        });

        renderDashboard();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(screen.getByRole('heading', { name: 'Initial Project' })).toBeInTheDocument();
        expect(requestedProjectUrls).toEqual(['/projects?limit=50&offset=0']);

        const searchInput = screen.getByRole('searchbox', { name: 'Search projects' });
        fireEvent.change(searchInput, { target: { value: 'alpha' } });

        // Must NOT trigger before 250ms
        await act(async () => {
          await vi.advanceTimersByTimeAsync(249);
        });
        expect(requestedProjectUrls).toEqual(['/projects?limit=50&offset=0']);

        // At 250ms -> triggers server search at offset=0
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1);
        });
        expect(requestedProjectUrls).toEqual([
          '/projects?limit=50&offset=0',
          '/projects?limit=50&offset=0&q=alpha',
        ]);
        expect(screen.getByRole('heading', { name: 'Alpha Beyond 50' })).toBeInTheDocument();

        // Load More forwards active search query and appends page 2
        const loadMoreBtn = screen.getByRole('button', { name: 'Load more projects' });
        await act(async () => {
          fireEvent.click(loadMoreBtn);
          await Promise.resolve();
        });
        expect(requestedProjectUrls).toEqual([
          '/projects?limit=50&offset=0',
          '/projects?limit=50&offset=0&q=alpha',
          '/projects?limit=50&offset=1&q=alpha',
        ]);
        expect(screen.getByRole('heading', { name: 'Alpha Beyond 50' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Alpha Page Two' })).toBeInTheDocument();

        // Clearing search triggers immediate unfiltered request without 250ms delay
        fireEvent.change(searchInput, { target: { value: '' } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(requestedProjectUrls[requestedProjectUrls.length - 1]).toBe(
          '/projects?limit=50&offset=0'
        );
        expect(screen.getByRole('heading', { name: 'Initial Project' })).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it('prevents stale rapid-search responses from overwriting newer results and handles empty/error states', async () => {
      vi.useFakeTimers();
      try {
        const deferredFirst = createDeferred<Response>();
        const signalsByQuery = new Map<string, AbortSignal | undefined>();

        fetchMock.mockImplementation(async (input, init) => {
          const url = new URL(String(input), 'http://localhost');
          if (url.pathname === '/projects/shared') {
            return jsonResponse([], 200);
          }
          if (url.pathname === '/projects') {
            const q = url.searchParams.get('q') ?? '';
            signalsByQuery.set(q, init?.signal as AbortSignal | undefined);
            if (q === 'first') return deferredFirst.promise;
            if (q === 'second') {
              return jsonResponse([makeBackendProject(202, 'Second Result', 7)], 200, {
                'X-Total-Count': '1',
              });
            }
            if (q === 'empty') {
              return jsonResponse([], 200, { 'X-Total-Count': '0' });
            }
            if (q === 'boom') {
              return jsonResponse({ detail: 'Search service unavailable' }, 503);
            }
            return jsonResponse([makeBackendProject(1, 'Baseline', 7)], 200, {
              'X-Total-Count': '1',
            });
          }
          return jsonResponse({}, 404);
        });

        renderDashboard();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(screen.getByRole('heading', { name: 'Baseline' })).toBeInTheDocument();

        const searchInput = screen.getByRole('searchbox', { name: 'Search projects' });

        // Rapid query 1 ('first') stays in flight
        fireEvent.change(searchInput, { target: { value: 'first' } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });
        expect(signalsByQuery.has('first')).toBe(true);

        // Rapid query 2 ('second') aborts 'first' and resolves
        fireEvent.change(searchInput, { target: { value: 'second' } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });
        expect(signalsByQuery.get('first')?.aborted).toBe(true);
        expect(screen.getByRole('heading', { name: 'Second Result' })).toBeInTheDocument();

        // Late resolution of 'first' must NOT overwrite 'Second Result'
        await act(async () => {
          deferredFirst.resolve(
            jsonResponse([makeBackendProject(101, 'Stale First Result', 7)], 200)
          );
          await Promise.resolve();
        });
        expect(screen.queryByRole('heading', { name: 'Stale First Result' })).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Second Result' })).toBeInTheDocument();

        // Empty search results render cleanly
        fireEvent.change(searchInput, { target: { value: 'empty' } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });
        expect(screen.getByText('No projects yet')).toBeInTheDocument();

        // Search API error shows error banner without leaving loading state stuck
        fireEvent.change(searchInput, { target: { value: 'boom' } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });
        expect(screen.getByText('Unable to load dashboard')).toBeInTheDocument();
        expect(screen.getByText('Search service unavailable')).toBeInTheDocument();
        expect(screen.queryByRole('status', { name: /loading/i })).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
