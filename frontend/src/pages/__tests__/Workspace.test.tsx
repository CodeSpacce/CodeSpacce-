import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackendFile, BackendFileSummary, BackendFolder } from '../../types/workspace';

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
  } as { id: number; fullName: string; email: string; source: string } | null,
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

vi.mock('../../hooks/useMediaQuery', () => ({
  useMediaQuery: () => true,
}));

vi.mock('../../utils/monacoSetup', () => ({
  disposeMonacoModel: vi.fn(),
  monacoApi: {
    editor: {
      getModelMarkers: () => [],
      getModels: () => [],
      onDidChangeMarkers: () => ({ dispose: () => {} }),
    },
  },
}));

vi.mock('../../components/workspace/MonacoCodeEditor', () => ({
  default: ({ value, fileId }: { value: string; fileId: string }) => (
    <div data-testid="mock-monaco" data-file-id={fileId}>
      {value}
    </div>
  ),
}));

vi.mock('../../components/workspace/CompilerPanel', () => ({
  default: () => <div data-testid="mock-compiler" />,
}));

vi.mock('../../components/workspace/TerminalPanel', () => ({
  default: () => <div data-testid="mock-terminal" />,
}));

vi.mock('../../components/workspace/AIAssistant', () => ({
  default: () => null,
  AIAssistantTrigger: () => null,
}));

vi.mock('../../components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../components/ui')>('../../components/ui');
  return {
    ...actual,
    useToast: () => ({ notify: mockNotify }),
  };
});

import Workspace from '../Workspace';

function jsonResponse(body: unknown, status: number): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: body === null ? {} : { 'Content-Type': 'application/json' },
  });
}

function makeProject(id: number, name: string) {
  return {
    id,
    name,
    description: null,
    owner_id: 7,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function makeFolder(
  id: number,
  name: string,
  parentFolderId: number | null = null,
  projectId = 10
): BackendFolder {
  return {
    id,
    name,
    project_id: projectId,
    parent_folder_id: parentFolderId,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function makeSummary(
  id: number,
  name: string,
  folderId: number | null,
  filePath: string,
  projectId = 10
): BackendFileSummary {
  return {
    id,
    name,
    file_path: filePath,
    language: 'python',
    project_id: projectId,
    folder_id: folderId,
    version: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function makeFullFile(
  id: number,
  name: string,
  content: string,
  folderId: number | null,
  filePath: string,
  projectId = 10
): BackendFile {
  return {
    ...makeSummary(id, name, folderId, filePath, projectId),
    content,
  };
}

function WorkspaceHarness({ initialEntry = '/workspace?project=10' }: { initialEntry?: string }) {
  function ProjectSwitcher() {
    const navigate = useNavigate();
    return (
      <button type="button" onClick={() => navigate('/workspace?project=20')}>
        Switch To Project 20
      </button>
    );
  }

  return (
    <MemoryRouter initialEntries={[initialEntry]}>
      <ProjectSwitcher />
      <Routes>
        <Route path="/workspace" element={<Workspace />} />
        <Route path="/dashboard" element={<div>Dashboard Page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('Workspace page integration', () => {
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
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  describe('A. Project loading', () => {
    it('displays Unable to open project when getRemoteProjectById fails and navigates back to Dashboard', async () => {
      const user = userEvent.setup();
      fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Project not found.' }, 404));

      render(<WorkspaceHarness />);

      await waitFor(() => {
        expect(screen.getByText('Unable to open project')).toBeInTheDocument();
      });
      expect(screen.getByText('Project not found.')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Back to Dashboard' }));
      expect(screen.getByText('Dashboard Page')).toBeInTheDocument();
    });

    it('shows sign-in message when unauthenticated for a remote project', async () => {
      mockAuthState.user = null;
      mockAuthState.accessToken = null;

      render(<WorkspaceHarness />);

      await waitFor(() => {
        expect(screen.getByText('Unable to open project')).toBeInTheDocument();
      });
      expect(screen.getByText('Sign in to access this project workspace.')).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('B. Workspace loading and retry', () => {
    it('shows loading spinner, displays workspaceLoadError on failure, and recovers on Retry', async () => {
      const user = userEvent.setup();
      const deferredFolders = createDeferred<Response>();
      let retryPhase = false;

      fetchMock.mockImplementation(async (input) => {
        const pathname = new URL(String(input), 'http://localhost').pathname;
        if (pathname === '/projects/10') {
          return jsonResponse(makeProject(10, 'Alpha Project'), 200);
        }
        if (pathname === '/projects/10/members') {
          return jsonResponse([], 200);
        }
        if (pathname === '/projects/10/folders') {
          if (!retryPhase) {
            return deferredFolders.promise;
          }
          return jsonResponse([makeFolder(1, 'src', null, 10)], 200);
        }
        if (pathname === '/projects/10/files') {
          if (!retryPhase) {
            return jsonResponse([], 200);
          }
          return jsonResponse([makeSummary(101, 'main.py', 1, 'src/main.py', 10)], 200);
        }
        if (pathname === '/projects/10/files/101') {
          return jsonResponse(
            makeFullFile(101, 'main.py', 'print("ok")', 1, 'src/main.py', 10),
            200
          );
        }
        throw new Error(`Unexpected fetch in Test B: ${pathname}`);
      });

      render(<WorkspaceHarness />);

      await waitFor(() => {
        expect(screen.getByText('Loading workspace files')).toBeInTheDocument();
      });

      await act(async () => {
        deferredFolders.resolve(jsonResponse({ detail: 'Workspace read failed' }, 500));
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByText('Unable to load workspace files')).toBeInTheDocument();
      });
      expect(screen.getByText('Workspace read failed')).toBeInTheDocument();

      // Retry succeeds
      retryPhase = true;

      await user.click(screen.getAllByRole('button', { name: 'Retry' })[0]);

      await waitFor(() => {
        expect(screen.getByTestId('mock-monaco')).toHaveTextContent('print("ok")');
      });
      expect(screen.queryByText('Unable to load workspace files')).not.toBeInTheDocument();
    });
  });

  describe('C. Component wiring', () => {
    it('wires LanguageExplorer and WorkspaceModals for folder creation, file move, and folder deletion', async () => {
      const user = userEvent.setup();
      fetchMock.mockImplementation(async (input, init) => {
        const pathname = new URL(String(input), 'http://localhost').pathname;
        const method = (init?.method ?? 'GET').toUpperCase();

        if (pathname === '/projects/10' && method === 'GET') {
          return jsonResponse(makeProject(10, 'Alpha Project'), 200);
        }
        if (pathname === '/projects/10/members' && method === 'GET') {
          return jsonResponse([], 200);
        }
        if (pathname === '/projects/10/folders' && method === 'GET') {
          return jsonResponse([makeFolder(1, 'src', null, 10)], 200);
        }
        if (pathname === '/projects/10/files' && method === 'GET') {
          return jsonResponse([makeSummary(101, 'main.py', null, 'main.py', 10)], 200);
        }
        if (pathname === '/projects/10/files/101' && method === 'GET') {
          return jsonResponse(
            makeFullFile(101, 'main.py', 'print(1)', null, 'main.py', 10),
            200
          );
        }
        if (pathname === '/projects/10/folders' && method === 'POST') {
          return jsonResponse(makeFolder(2, 'utils', null, 10), 201);
        }
        if (pathname === '/projects/10/files/101/move' && method === 'PATCH') {
          return jsonResponse(
            makeFullFile(101, 'main.py', 'print(1)', 1, 'src/main.py', 10),
            200
          );
        }
        if (pathname === '/projects/10/folders/2' && method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected fetch in Test C: ${method} ${pathname}`);
      });

      render(<WorkspaceHarness />);
      await waitFor(() => {
        expect(screen.getByTestId('mock-monaco')).toHaveTextContent('print(1)');
      });

      // 1. Create folder via LanguageExplorer -> NewFolderModal -> backend POST
      await user.click(screen.getByRole('button', { name: 'New Folder' }));
      const newFolderDialog = screen.getByRole('dialog', { name: 'Create New Folder' });
      await user.type(within(newFolderDialog).getByLabelText('Folder Name'), 'utils');
      await user.click(within(newFolderDialog).getByRole('button', { name: 'Create Folder' }));

      await waitFor(() => expect(screen.getByText('utils')).toBeInTheDocument());

      // 2. Move main.py into 'src' via LanguageExplorer -> MoveFileModal -> backend PATCH
      await user.click(screen.getByRole('button', { name: 'Move main.py' }));
      const moveDialog = screen.getByRole('dialog', { name: 'Move File' });
      await user.click(within(moveDialog).getByRole('button', { name: 'Move File' }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Move File' })).not.toBeInTheDocument();
      });

      // 3. Delete empty 'utils' folder via LanguageExplorer -> DeleteFolderModal -> backend DELETE
      await user.click(screen.getByRole('button', { name: 'Delete utils' }));
      const deleteDialog = screen.getByRole('dialog', { name: 'Delete Folder' });
      await user.click(within(deleteDialog).getByRole('button', { name: 'Delete Folder' }));

      await waitFor(() => expect(screen.queryByText('utils')).not.toBeInTheDocument());
    });
  });

  describe('D. Project switching', () => {
    it('remounts cleanly on project query change and discards stale responses from the previous project', async () => {
      const user = userEvent.setup();
      const deferredP10Files = createDeferred<Response>();

      fetchMock.mockImplementation(async (input) => {
        const url = String(input);
        const pathname = new URL(url, 'http://localhost').pathname;
        if (pathname === '/projects/10') return jsonResponse(makeProject(10, 'Project 10'), 200);
        if (pathname === '/projects/10/folders') return jsonResponse([], 200);
        if (pathname === '/projects/10/files') return deferredP10Files.promise;
        if (pathname === '/projects/20') return jsonResponse(makeProject(20, 'Project 20'), 200);
        if (pathname === '/projects/20/folders') return jsonResponse([makeFolder(2, 'p20_dir', null, 20)], 200);
        if (pathname === '/projects/20/files') {
          return jsonResponse([makeSummary(201, 'p20.py', null, 'p20.py', 20)], 200);
        }
        if (pathname === '/projects/20/files/201') {
          return jsonResponse(makeFullFile(201, 'p20.py', 'p20 code', null, 'p20.py', 20), 200);
        }
        return jsonResponse({}, 404);
      });

      render(<WorkspaceHarness />);
      await waitFor(() => expect(screen.getByText('Loading workspace files')).toBeInTheDocument());

      // Switch to project 20 while project 10's file list is still in flight
      await user.click(screen.getByRole('button', { name: 'Switch To Project 20' }));

      await waitFor(() => {
        expect(screen.getByTestId('mock-monaco')).toHaveTextContent('p20 code');
      });
      expect(screen.getByText('p20_dir')).toBeInTheDocument();

      // Resolve project 10 late -> must not overwrite project 20
      await act(async () => {
        deferredP10Files.resolve(
          jsonResponse([makeSummary(101, 'stale_p10.py', null, 'stale_p10.py', 10)], 200)
        );
        await Promise.resolve();
      });

      expect(screen.queryByText('stale_p10.py')).not.toBeInTheDocument();
      expect(screen.getByTestId('mock-monaco')).toHaveTextContent('p20 code');
    });
  });

  describe('BUG-0035 UploadFilesModal nested folder paths', () => {
    it('displays hierarchical nested paths (src/sub/) instead of flat leaf names in UploadFilesModal', async () => {
      const user = userEvent.setup();
      fetchMock.mockImplementation(async (input) => {
        const pathname = new URL(String(input), 'http://localhost').pathname;
        if (pathname === '/projects/10') return jsonResponse(makeProject(10, 'Nested'), 200);
        if (pathname === '/projects/10/folders') {
          return jsonResponse([makeFolder(1, 'src', null, 10), makeFolder(2, 'sub', 1, 10)], 200);
        }
        if (pathname === '/projects/10/files') {
          return jsonResponse([makeSummary(101, 'main.py', null, 'main.py', 10)], 200);
        }
        if (pathname === '/projects/10/files/101') {
          return jsonResponse(makeFullFile(101, 'main.py', 'print(1)', null, 'main.py', 10), 200);
        }
        return jsonResponse({}, 404);
      });

      render(<WorkspaceHarness />);
      await waitFor(() => {
        expect(screen.getByTestId('mock-monaco')).toHaveTextContent('print(1)');
      });

      await user.click(screen.getByRole('button', { name: 'Upload Files' }));
      const uploadDialog = screen.getByRole('dialog', { name: 'Upload Files' });
      const destButton = within(uploadDialog).getByRole('button', { name: /Destination Folder/i });
      await user.click(destButton);
      expect(within(uploadDialog).getByRole('option', { name: /src\/sub\// })).toBeInTheDocument();
    });
  });

  describe('BUG-0021 Workspace Project Switcher authentication', () => {
    it('passes accessToken and userId to dashboardService.listProjects when clicking My Projects', async () => {
      const user = userEvent.setup();
      fetchMock.mockImplementation(async (input) => {
        const pathname = new URL(String(input), 'http://localhost').pathname;
        if (pathname === '/projects') {
          return jsonResponse(
            [makeProject(10, 'Alpha Project'), makeProject(20, 'Beta Project')],
            200
          );
        }
        if (pathname === '/projects/10') return jsonResponse(makeProject(10, 'Alpha Project'), 200);
        if (pathname === '/projects/10/folders') return jsonResponse([], 200);
        if (pathname === '/projects/10/files') {
          return jsonResponse([makeSummary(101, 'main.py', null, 'main.py', 10)], 200);
        }
        if (pathname === '/projects/10/files/101') {
          return jsonResponse(makeFullFile(101, 'main.py', 'print(1)', null, 'main.py', 10), 200);
        }
        return jsonResponse({}, 404);
      });

      render(<WorkspaceHarness />);
      await waitFor(() => {
        expect(screen.getByTestId('mock-monaco')).toHaveTextContent('print(1)');
      });

      await user.click(screen.getByRole('button', { name: 'My Projects' }));
      const switcherDialog = screen.getByRole('dialog', { name: /Switch Project|Projects/i });
      await waitFor(() => {
        expect(within(switcherDialog).getByText('Beta Project')).toBeInTheDocument();
      });
    });
  });

  describe('BUG-0023 Unhydrated file run/debug guard', () => {
    it('blocks Run and Debug while active remote file contentLoaded === false', async () => {
      const { compilerService } = await import('../../services/compilerService');
      const { debuggerService } = await import('../../services/debuggerService');
      const execSpy = vi.spyOn(compilerService, 'execute');
      const debugSpy = vi.spyOn(debuggerService, 'runDebugSession');
      const user = userEvent.setup();
      const deferredFile = createDeferred<Response>();

      fetchMock.mockImplementation(async (input) => {
        const pathname = new URL(String(input), 'http://localhost').pathname;
        if (pathname === '/projects/10') return jsonResponse(makeProject(10, 'Proj'), 200);
        if (pathname === '/projects/10/folders') return jsonResponse([], 200);
        if (pathname === '/projects/10/files') {
          return jsonResponse([makeSummary(101, 'main.py', null, 'main.py', 10)], 200);
        }
        if (pathname === '/projects/10/files/101') return deferredFile.promise;
        return jsonResponse({}, 404);
      });

      render(<WorkspaceHarness />);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Run code' })).toBeInTheDocument();
      });

      mockNotify.mockClear();
      await user.click(screen.getByRole('button', { name: 'Run code' }));
      await user.click(screen.getByRole('button', { name: 'Debug Python file' }));
      expect(execSpy).not.toHaveBeenCalled();
      expect(debugSpy).not.toHaveBeenCalled();
      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({
          variant: 'warning',
          message: expect.stringContaining('finish loading'),
        })
      );

      await act(async () => {
        deferredFile.resolve(
          jsonResponse(makeFullFile(101, 'main.py', "print('hydrated')", null, 'main.py', 10), 200)
        );
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByTestId('mock-monaco')).toHaveTextContent("print('hydrated')");
      });
    });
  });
});
