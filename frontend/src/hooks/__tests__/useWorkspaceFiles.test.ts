import { createElement, StrictMode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

const mockState = vi.hoisted(() => ({
  apiConfigured: true,
  auth: {
    user: { id: 7 } as { id: number } | null,
    accessToken: 'token-user-7' as string | null,
    isAuthInitializing: false,
  },
}));

const mockWorkspaceService = vi.hoisted(() => ({
  listFolders: vi.fn(),
  createFolder: vi.fn(),
  renameFolder: vi.fn(),
  deleteFolder: vi.fn(),
  listFiles: vi.fn(),
  getFile: vi.fn(),
  createFile: vi.fn(),
  updateFile: vi.fn(),
  moveFile: vi.fn(),
  deleteFile: vi.fn(),
  loadLocalProject: vi.fn(),
  saveLocalProject: vi.fn(),
}));

const mockDashboardService = vi.hoisted(() => ({
  syncProjectStats: vi.fn(),
  appendActivity: vi.fn(),
}));

const mockDisposeMonacoModel = vi.hoisted(() => vi.fn());

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client');
  return {
    ...actual,
    isApiConfigured: () => mockState.apiConfigured,
  };
});

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockState.auth,
}));

vi.mock('../../services/workspaceService', async () => {
  const actual = await vi.importActual<typeof import('../../services/workspaceService')>(
    '../../services/workspaceService'
  );
  return {
    ...actual,
    workspaceService: mockWorkspaceService,
  };
});

vi.mock('../../services/dashboardService', () => ({
  dashboardService: mockDashboardService,
}));

vi.mock('../../utils/monacoSetup', () => ({
  disposeMonacoModel: mockDisposeMonacoModel,
}));

vi.mock('../../utils/monacoModelDisposal', () => ({
  disposeMonacoModel: mockDisposeMonacoModel,
}));

import { ApiClientError } from '../../api/client';
import {
  deriveProjectPermissions,
  type EffectiveProjectPermissions,
} from '../../utils/projectPermissions';
import { useWorkspaceFiles } from '../useWorkspaceFiles';

const NOW = '2026-12-28T10:00:00Z';

function makeFolder(id: number, name: string, parentId: number | null = null): BackendFolder {
  return {
    id,
    name,
    project_id: 10,
    parent_folder_id: parentId,
    created_at: NOW,
    updated_at: NOW,
  };
}

function makeSummary(
  id: number,
  name: string,
  folderId: number | null = null,
  filePath?: string,
  version = 1
): BackendFileSummary {
  return {
    id,
    name,
    file_path: filePath ?? name,
    language: 'python',
    project_id: 10,
    folder_id: folderId,
    version,
    created_at: NOW,
    updated_at: NOW,
  };
}

function makeFullFile(
  id: number,
  name: string,
  content: string,
  folderId: number | null = null,
  filePath?: string,
  version = 1
): BackendFile {
  return {
    ...makeSummary(id, name, folderId, filePath, version),
    content,
  };
}

describe('useWorkspaceFiles', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockState.apiConfigured = true;
    mockState.auth = {
      user: { id: 7 },
      accessToken: 'token-user-7',
      isAuthInitializing: false,
    };

    Object.values(mockWorkspaceService).forEach((fn) => fn.mockReset());
    mockDashboardService.syncProjectStats.mockReset();
    mockDashboardService.appendActivity.mockReset();
    mockDisposeMonacoModel.mockReset();

    mockWorkspaceService.loadLocalProject.mockReturnValue({
      files: null,
      activeFileId: null,
      openTabIds: null,
    });
    mockWorkspaceService.saveLocalProject.mockReturnValue({ ok: true });
  });

  describe('A. Folder deletion and unsaved data protection', () => {
    it('blocks deletion when a direct or nested descendant file is dirty', async () => {
      const fSrc = makeFolder(1, 'src', null);
      const fSub = makeFolder(2, 'utils', 1);
      const fileNested = makeSummary(101, 'helper.py', 2, 'src/utils/helper.py');

      mockWorkspaceService.listFolders.mockResolvedValue([fSrc, fSub]);
      mockWorkspaceService.listFiles.mockResolvedValue([fileNested]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'helper.py', 'print(1)', 2, 'src/utils/helper.py')
      );

      const onNotify = vi.fn();
      const { result } = renderHook(() =>
        useWorkspaceFiles({ projectId: '10', onNotify })
      );

      await waitFor(() => {
        expect(result.current.isWorkspaceLoading).toBe(false);
        expect(result.current.activeFile?.contentLoaded).toBe(true);
      });

      act(() => {
        result.current.updateFileContent('print(2) # dirty');
      });

      // Deleting parent folder (1) must be blocked by dirty grandchild (101 in folder 2)
      let deletedParent = true;
      await act(async () => {
        deletedParent = await result.current.deleteFolder(1);
      });
      expect(deletedParent).toBe(false);
      expect(mockWorkspaceService.deleteFolder).not.toHaveBeenCalled();

      // Deleting direct folder (2) must also be blocked
      let deletedDirect = true;
      await act(async () => {
        deletedDirect = await result.current.deleteFolder(2);
      });
      expect(deletedDirect).toBe(false);
      expect(mockWorkspaceService.deleteFolder).not.toHaveBeenCalled();
      expect(onNotify).toHaveBeenCalledWith(
        'warning',
        expect.stringContaining('unsaved changes')
      );
      expect(result.current.folders).toHaveLength(2);
      expect(result.current.files).toHaveLength(1);
    });

    it('preserves folders, files, tabs, and Monaco models if backend delete fails', async () => {
      const fSrc = makeFolder(1, 'src', null);
      const file1 = makeSummary(101, 'a.py', 1, 'src/a.py');

      mockWorkspaceService.listFolders.mockResolvedValue([fSrc]);
      mockWorkspaceService.listFiles.mockResolvedValue([file1]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'a.py', 'a = 1', 1, 'src/a.py')
      );
      mockWorkspaceService.deleteFolder.mockRejectedValue(
        new ApiClientError({
          status: 403,
          code: 'FORBIDDEN',
          message: 'Forbidden',
        })
      );

      const onNotify = vi.fn();
      const { result } = renderHook(() =>
        useWorkspaceFiles({ projectId: '10', onNotify })
      );

      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));
      mockDashboardService.syncProjectStats.mockClear();

      let deleted = true;
      await act(async () => {
        deleted = await result.current.deleteFolder(1);
      });

      expect(deleted).toBe(false);
      expect(result.current.folders).toHaveLength(1);
      expect(result.current.files).toHaveLength(1);
      expect(result.current.openTabs).toHaveLength(1);
      expect(mockDisposeMonacoModel).not.toHaveBeenCalled();
      expect(mockDashboardService.syncProjectStats).not.toHaveBeenCalled();
      expect(onNotify).toHaveBeenCalledWith('error', 'Forbidden');
    });

    it('cascades cleanup, disposes Monaco models, and switches active tab to remaining open file', async () => {
      const fSrc = makeFolder(1, 'src', null);
      const fSub = makeFolder(2, 'sub', 1);
      const f1 = makeSummary(101, 'in_src.py', 1, 'src/in_src.py');
      const f2 = makeSummary(102, 'in_sub.py', 2, 'src/sub/in_sub.py');
      const fRoot = makeSummary(103, 'root.py', null, 'root.py');

      mockWorkspaceService.listFolders.mockResolvedValue([fSrc, fSub]);
      mockWorkspaceService.listFiles.mockResolvedValue([f1, f2, fRoot]);
      mockWorkspaceService.getFile.mockImplementation(async (_pid, fid) => {
        if (String(fid) === '101') return makeFullFile(101, 'in_src.py', 'x = 1', 1, 'src/in_src.py');
        if (String(fid) === '103') return makeFullFile(103, 'root.py', 'r = 3', null, 'root.py');
        return makeFullFile(102, 'in_sub.py', 'y = 2', 2, 'src/sub/in_sub.py');
      });
      mockWorkspaceService.deleteFolder.mockResolvedValue(undefined);

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFileId).toBe('101'));

      // Open root.py (103) as a second tab, then switch active back to 101
      act(() => {
        result.current.openFile('103');
      });
      await waitFor(() => {
        expect(result.current.files.find((f) => f.id === '103')?.contentLoaded).toBe(true);
      });
      act(() => {
        result.current.openFile('101');
      });

      await act(async () => {
        const ok = await result.current.deleteFolder(1);
        expect(ok).toBe(true);
      });

      expect(result.current.folders).toEqual([]);
      expect(result.current.files.map((f) => f.id)).toEqual(['103']);
      expect(result.current.openTabs.map((t) => t.id)).toEqual(['103']);
      expect(result.current.activeFileId).toBe('103');
      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('101');
      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('split-101');
      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('102');
      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('split-102');
      expect(mockDashboardService.syncProjectStats).toHaveBeenLastCalledWith('10', 1, 7);
    });

    it('hydrates an unhydrated replacement tab when active file folder is deleted', async () => {
      const fSrc = makeFolder(1, 'src', null);
      const f1 = makeSummary(101, 'in_src.py', 1, 'src/in_src.py');
      const fRoot = makeSummary(103, 'root.py', null, 'root.py');

      // Seed saved tabs with both 103 and 101 open, 101 active (so 103 starts unhydrated)
      window.localStorage.setItem(
        'codespacce-project-tabs-v2:user-7:10',
        JSON.stringify(['103', '101'])
      );
      window.localStorage.setItem('codespacce-project-active-v2:user-7:10', '101');

      mockWorkspaceService.listFolders.mockResolvedValue([fSrc]);
      mockWorkspaceService.listFiles.mockResolvedValue([f1, fRoot]);
      mockWorkspaceService.getFile.mockImplementation(async (_pid, fid) => {
        if (String(fid) === '101') return makeFullFile(101, 'in_src.py', 'src', 1, 'src/in_src.py');
        return makeFullFile(103, 'root.py', 'hydrated root', null, 'root.py');
      });
      mockWorkspaceService.deleteFolder.mockResolvedValue(undefined);

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFileId).toBe('101'));
      expect(result.current.files.find((f) => f.id === '103')?.contentLoaded).toBe(false);

      await act(async () => {
        await result.current.deleteFolder(1);
      });

      await waitFor(() => {
        expect(result.current.activeFileId).toBe('103');
        expect(result.current.activeFile?.contentLoaded).toBe(true);
        expect(result.current.activeFile?.content).toBe('hydrated root');
      });
    });
  });

  describe('B. Concurrent state preservation', () => {
    it('renameFolder preserves concurrent sibling folder creation and file creation', async () => {
      const f1 = makeFolder(1, 'src', null);
      const f2 = makeFolder(2, 'tests', null);
      const fileInSrc = makeSummary(101, 'main.py', 1, 'src/main.py');

      mockWorkspaceService.listFolders.mockResolvedValue([f1, f2]);
      mockWorkspaceService.listFiles.mockResolvedValue([fileInSrc]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print(1)', 1, 'src/main.py')
      );

      const renameDeferred = createDeferred<BackendFolder>();
      mockWorkspaceService.renameFolder.mockReturnValue(renameDeferred.promise);
      mockWorkspaceService.createFolder.mockResolvedValue(makeFolder(3, 'docs', null));
      mockWorkspaceService.createFile.mockResolvedValue(
        makeFullFile(102, 'extra.py', '# new', 2, 'tests/extra.py')
      );

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      let renamePromise!: Promise<BackendFolder | null>;
      act(() => {
        renamePromise = result.current.renameFolder(1, 'app');
      });

      // Concurrent sibling folder + file creation while renameFolder is in flight
      await act(async () => {
        await result.current.createFolder('docs', null);
        await result.current.createFile('extra.py', 'python', 2);
      });

      await act(async () => {
        renameDeferred.resolve(makeFolder(1, 'app', null));
        await renamePromise;
      });

      expect(result.current.folders.map((f) => `${f.id}:${f.name}`)).toEqual([
        '1:app',
        '2:tests',
        '3:docs',
      ]);
      expect(result.current.files.map((f) => f.id)).toEqual(['101', '102']);
      expect(result.current.files.find((f) => f.id === '101')?.filePath).toBe('app/main.py');
    });

    it('deleteFolder preserves unrelated files created while deletion is in flight', async () => {
      const f1 = makeFolder(1, 'temp', null);
      const fileInTemp = makeSummary(101, 'old.py', 1, 'temp/old.py');

      mockWorkspaceService.listFolders.mockResolvedValue([f1]);
      mockWorkspaceService.listFiles.mockResolvedValue([fileInTemp]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'old.py', 'x = 1', 1, 'temp/old.py')
      );

      const deleteDeferred = createDeferred<void>();
      mockWorkspaceService.deleteFolder.mockReturnValue(deleteDeferred.promise);
      mockWorkspaceService.createFile.mockResolvedValue(
        makeFullFile(102, 'keep.py', 'keep = True', null, 'keep.py')
      );

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      let deletePromise!: Promise<boolean>;
      act(() => {
        deletePromise = result.current.deleteFolder(1);
      });

      await act(async () => {
        await result.current.createFile('keep.py', 'python', null);
      });

      await act(async () => {
        deleteDeferred.resolve(undefined);
        await deletePromise;
      });

      expect(result.current.folders).toEqual([]);
      expect(result.current.files.map((f) => f.id)).toEqual(['102']);
    });
  });

  describe('C. File movement', () => {
    it('moves dirty file, preserves content & Monaco model, and uses new version on save', async () => {
      const f1 = makeFolder(1, 'src', null);
      const file = makeSummary(101, 'main.py', null, 'main.py', 1);

      mockWorkspaceService.listFolders.mockResolvedValue([f1]);
      mockWorkspaceService.listFiles.mockResolvedValue([file]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'v1', null, 'main.py', 1)
      );
      mockWorkspaceService.moveFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'v1', 1, 'src/main.py', 2)
      );
      mockWorkspaceService.updateFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'v1-edited', 1, 'src/main.py', 3)
      );

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      act(() => {
        result.current.updateFileContent('v1-edited');
      });

      await act(async () => {
        await result.current.moveFile('101', 1);
      });

      expect(result.current.activeFile?.folderId).toBe(1);
      expect(result.current.activeFile?.filePath).toBe('src/main.py');
      expect(result.current.activeFile?.version).toBe(2);
      expect(result.current.activeFile?.content).toBe('v1-edited');
      expect(mockDisposeMonacoModel).not.toHaveBeenCalled();

      await act(async () => {
        await result.current.saveFile();
      });

      expect(mockWorkspaceService.updateFile).toHaveBeenCalledWith(
        '10',
        '101',
        { content: 'v1-edited', expected_version: 2 },
        'token-user-7'
      );
      expect(result.current.activeFile?.version).toBe(3);
    });

    it('preserves file state and tabs when moveFile fails with 409 conflict', async () => {
      const f1 = makeFolder(1, 'src', null);
      const file = makeSummary(101, 'main.py', null, 'main.py', 1);

      mockWorkspaceService.listFolders.mockResolvedValue([f1]);
      mockWorkspaceService.listFiles.mockResolvedValue([file]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'v1', null, 'main.py', 1)
      );
      mockWorkspaceService.moveFile.mockRejectedValue(
        new ApiClientError({
          status: 409,
          code: 'CONFLICT',
          message: 'A file with this name already exists in the destination folder.',
        })
      );

      const onNotify = vi.fn();
      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10', onNotify }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      let moved = null as unknown;
      await act(async () => {
        moved = await result.current.moveFile('101', 1);
      });

      expect(moved).toBeNull();
      expect(result.current.activeFile?.folderId).toBeNull();
      expect(result.current.activeFile?.filePath).toBe('main.py');
      expect(result.current.activeFileId).toBe('101');
      expect(onNotify).toHaveBeenCalledWith(
        'error',
        'A file with this name already exists in the destination folder.'
      );
    });
  });

  describe('D. Save and discard safety', () => {
    it('aborts pending tab close on 409 save failure and preserves unsaved content', async () => {
      const file = makeSummary(101, 'main.py', null, 'main.py', 1);
      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([file]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'v1', null, 'main.py', 1)
      );
      mockWorkspaceService.updateFile.mockRejectedValue(
        new ApiClientError({
          status: 409,
          code: 'CONFLICT',
          message: 'File was modified concurrently.',
          conflict: { current_version: 2, expected_version: 1 },
        })
      );

      const onNotify = vi.fn();
      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10', onNotify }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      act(() => {
        result.current.updateFileContent('unsaved edits');
      });
      act(() => {
        result.current.requestCloseTab('101');
      });
      expect(result.current.pendingDiscard?.type).toBe('close-tab');

      await act(async () => {
        await result.current.resolvePendingDiscard('save');
      });

      expect(result.current.openTabs.map((t) => t.id)).toEqual(['101']);
      expect(result.current.activeFile?.content).toBe('unsaved edits');
      expect(result.current.saveStatus).toBe('error');
      expect(onNotify).toHaveBeenCalledWith('error', expect.stringContaining('server version 2'));
    });

    it('completes pending tab close when save succeeds', async () => {
      const file = makeSummary(101, 'main.py', null, 'main.py', 1);
      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([file]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'v1', null, 'main.py', 1)
      );
      mockWorkspaceService.updateFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'v2', null, 'main.py', 2)
      );

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      act(() => {
        result.current.updateFileContent('v2');
        result.current.requestCloseTab('101');
      });

      await act(async () => {
        await result.current.resolvePendingDiscard('save');
      });

      expect(result.current.openTabs).toEqual([]);
      expect(result.current.activeFileId).toBeNull();
    });

    it('returns false on network failure during saveFile without losing unsaved content', async () => {
      const file = makeSummary(101, 'main.py', null, 'main.py', 1);
      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([file]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'v1', null, 'main.py', 1)
      );
      mockWorkspaceService.updateFile.mockRejectedValue(new Error('Network connection lost'));

      const onNotify = vi.fn();
      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10', onNotify }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      act(() => {
        result.current.updateFileContent('unsaved network edits');
      });

      let saved = true;
      await act(async () => {
        saved = await result.current.saveFile();
      });

      expect(saved).toBe(false);
      expect(result.current.saveStatus).toBe('error');
      expect(result.current.openTabs.map((t) => t.id)).toEqual(['101']);
      expect(result.current.activeFileId).toBe('101');
      expect(result.current.activeFile?.content).toBe('unsaved network edits');
      expect(result.current.activeFile?.savedContent).toBe('v1');
      expect(mockWorkspaceService.deleteFile).not.toHaveBeenCalled();
      expect(onNotify).toHaveBeenCalledWith('error', 'Network connection lost');
    });

    it('aborts pending delete-file discard when saveFile returns false', async () => {
      const file = makeSummary(101, 'main.py', null, 'main.py', 1);
      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([file]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'v1', null, 'main.py', 1)
      );
      mockWorkspaceService.updateFile.mockRejectedValue(new Error('Network timeout'));

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      act(() => {
        result.current.updateFileContent('dirty before delete');
      });
      act(() => {
        result.current.requestDeleteFile('101');
      });
      expect(result.current.pendingDiscard?.type).toBe('delete-file');

      await act(async () => {
        await result.current.resolvePendingDiscard('save');
      });

      expect(mockWorkspaceService.deleteFile).not.toHaveBeenCalled();
      expect(mockDisposeMonacoModel).not.toHaveBeenCalled();
      expect(result.current.files.map((f) => f.id)).toEqual(['101']);
      expect(result.current.openTabs.map((t) => t.id)).toEqual(['101']);
      expect(result.current.activeFileId).toBe('101');
      expect(result.current.activeFile?.content).toBe('dirty before delete');
      expect(result.current.activeFile?.savedContent).toBe('v1');
    });
  });

  describe('E. Hydration and stale responses', () => {
    it('discards stale hydration response after switching projectId', async () => {
      const p10Folders = createDeferred<BackendFolder[]>();
      const p10Files = createDeferred<BackendFileSummary[]>();

      mockWorkspaceService.listFolders.mockImplementation(async (pid) => {
        if (String(pid) === '10') return p10Folders.promise;
        return [makeFolder(20, 'p20_dir', null)];
      });
      mockWorkspaceService.listFiles.mockImplementation(async (pid) => {
        if (String(pid) === '10') return p10Files.promise;
        return [makeSummary(201, 'p20.py', null, 'p20.py')];
      });
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(201, 'p20.py', 'p20 content', null, 'p20.py')
      );

      const { result, rerender } = renderHook(
        ({ pid }: { pid: string }) => useWorkspaceFiles({ projectId: pid }),
        { initialProps: { pid: '10' } }
      );

      // Switch to project 20 while project 10 is still pending
      rerender({ pid: '20' });
      await waitFor(() => {
        expect(result.current.isWorkspaceLoading).toBe(false);
        expect(result.current.files.map((f) => f.id)).toEqual(['201']);
      });

      // Now resolve project 10 late -> must be ignored
      await act(async () => {
        p10Folders.resolve([makeFolder(99, 'stale', null)]);
        p10Files.resolve([makeSummary(999, 'stale.py', null, 'stale.py')]);
        await Promise.resolve();
      });

      expect(result.current.folders.map((f) => f.id)).toEqual([20]);
      expect(result.current.files.map((f) => f.id)).toEqual(['201']);
    });

    it('preserves modified local content, version, and savedContent while hydrating another file', async () => {
      const f1 = makeSummary(101, 'main.py', null, 'main.py', 3);
      const f2 = makeSummary(102, 'helper.py', null, 'helper.py', 1);
      const deferredF2 = createDeferred<BackendFile>();

      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([f1, f2]);
      mockWorkspaceService.getFile.mockImplementation(async (_pid, fid) => {
        if (String(fid) === '101') {
          return makeFullFile(101, 'main.py', 'saved v3', null, 'main.py', 3);
        }
        return deferredF2.promise;
      });

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      // Start hydration for 102, then switch back to 101 and modify it while 102 is in flight
      act(() => {
        result.current.openFile('102');
      });
      act(() => {
        result.current.openFile('101');
      });
      act(() => {
        result.current.updateFileContent('newer local edits');
      });

      // Re-opening already-loaded 101 must not trigger another getFile for 101
      expect(mockWorkspaceService.getFile).toHaveBeenCalledTimes(2);

      // Resolve delayed fetch for 102
      await act(async () => {
        deferredF2.resolve(makeFullFile(102, 'helper.py', 'helper body', null, 'helper.py', 1));
        await Promise.resolve();
      });

      const file101 = result.current.files.find((f) => f.id === '101');
      const file102 = result.current.files.find((f) => f.id === '102');
      expect(file101?.content).toBe('newer local edits');
      expect(file101?.savedContent).toBe('saved v3');
      expect(file101?.version).toBe(3);
      expect(file102?.content).toBe('helper body');
      expect(file102?.contentLoaded).toBe(true);
    });

    it('ignores resolved backend content request after hook unmounts', async () => {
      const file = makeSummary(101, 'main.py', null, 'main.py', 1);
      const deferredContent = createDeferred<BackendFile>();

      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([file]);
      mockWorkspaceService.getFile.mockReturnValue(deferredContent.promise);

      const onNotify = vi.fn();
      const onLog = vi.fn();
      const { result, unmount } = renderHook(() =>
        useWorkspaceFiles({ projectId: '10', onNotify, onLog })
      );

      await waitFor(() =>
        expect(mockWorkspaceService.getFile).toHaveBeenCalledWith(
          '10',
          '101',
          'token-user-7',
          expect.any(AbortSignal)
        )
      );
      expect(result.current.isWorkspaceLoading).toBe(true);

      unmount();

      await act(async () => {
        deferredContent.resolve(makeFullFile(101, 'main.py', 'late content', null, 'main.py', 1));
        await Promise.resolve();
      });

      expect(onNotify).not.toHaveBeenCalled();
      expect(onLog).not.toHaveBeenCalled();
    });

    it('ignores rejected hydrateRemoteFileContent getFile after hook unmounts', async () => {
      const f1 = makeSummary(101, 'main.py', null, 'main.py', 1);
      const f2 = makeSummary(102, 'lazy.py', null, 'lazy.py', 1);
      const deferredLazy = createDeferred<BackendFile>();

      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([f1, f2]);
      mockWorkspaceService.getFile.mockImplementation(async (_pid, fid) => {
        if (String(fid) === '101') {
          return makeFullFile(101, 'main.py', 'loaded', null, 'main.py', 1);
        }
        return deferredLazy.promise;
      });

      const onNotify = vi.fn();
      const onLog = vi.fn();
      const { result, unmount } = renderHook(() =>
        useWorkspaceFiles({ projectId: '10', onNotify, onLog })
      );

      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      act(() => {
        result.current.openFile('102');
      });
      await waitFor(() =>
        expect(mockWorkspaceService.getFile).toHaveBeenCalledWith(
          '10',
          '102',
          'token-user-7',
          expect.any(AbortSignal)
        )
      );

      unmount();

      await act(async () => {
        deferredLazy.reject(new Error('Request timed out'));
        await Promise.resolve();
      });

      expect(onNotify).not.toHaveBeenCalled();
      expect(onLog).not.toHaveBeenCalled();
    });

    it('ignores resolved hydrateRemoteFileContent getFile after hook unmounts', async () => {
      const f1 = makeSummary(101, 'main.py', null, 'main.py', 1);
      const f2 = makeSummary(102, 'lazy.py', null, 'lazy.py', 1);
      const deferredLazy = createDeferred<BackendFile>();

      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([f1, f2]);
      mockWorkspaceService.getFile.mockImplementation(async (_pid, fid) => {
        if (String(fid) === '101') {
          return makeFullFile(101, 'main.py', 'loaded', null, 'main.py', 1);
        }
        return deferredLazy.promise;
      });

      const onNotify = vi.fn();
      const onLog = vi.fn();
      const { result, unmount } = renderHook(() =>
        useWorkspaceFiles({ projectId: '10', onNotify, onLog })
      );

      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      act(() => {
        result.current.openFile('102');
      });
      await waitFor(() =>
        expect(mockWorkspaceService.getFile).toHaveBeenCalledWith(
          '10',
          '102',
          'token-user-7',
          expect.any(AbortSignal)
        )
      );

      unmount();

      await act(async () => {
        deferredLazy.resolve(makeFullFile(102, 'lazy.py', 'lazy body', null, 'lazy.py', 1));
        await Promise.resolve();
      });

      expect(onNotify).not.toHaveBeenCalled();
      expect(onLog).not.toHaveBeenCalled();
    });

    it('aborts in-flight read AbortSignals on project switch and unmount', async () => {
      const signals: AbortSignal[] = [];
      const p10Folders = createDeferred<BackendFolder[]>();
      const p10Files = createDeferred<BackendFileSummary[]>();
      const lazyFile = createDeferred<BackendFile>();

      mockWorkspaceService.listFolders.mockImplementation(async (pid, _tok, signal) => {
        if (signal) signals.push(signal);
        if (String(pid) === '10') return p10Folders.promise;
        return [];
      });
      mockWorkspaceService.listFiles.mockImplementation(async (pid, _tok, signal) => {
        if (signal) signals.push(signal);
        if (String(pid) === '10') return p10Files.promise;
        return [makeSummary(201, 'p20.py', null, 'p20.py')];
      });
      mockWorkspaceService.getFile.mockImplementation(async (_pid, _fid, _tok, signal) => {
        if (signal) signals.push(signal);
        return lazyFile.promise;
      });

      const { result, rerender, unmount } = renderHook(
        ({ pid }: { pid: string }) => useWorkspaceFiles({ projectId: pid }),
        { initialProps: { pid: '10' } }
      );

      await waitFor(() => expect(signals).toHaveLength(2));
      expect(signals[0].aborted).toBe(false);

      // Switching project aborts project 10's read signals
      rerender({ pid: '20' });
      expect(signals[0].aborted).toBe(true);
      expect(signals[1].aborted).toBe(true);

      await waitFor(() => expect(mockWorkspaceService.getFile).toHaveBeenCalledTimes(1));
      const activeGetSignal = signals[signals.length - 1];
      expect(activeGetSignal.aborted).toBe(false);

      // Unmounting aborts the active project's pending content signal
      unmount();
      expect(activeGetSignal.aborted).toBe(true);
      expect(result.current.isWorkspaceLoading).toBe(true);

      await act(async () => {
        p10Folders.resolve([]);
        p10Files.resolve([]);
        lazyFile.resolve(makeFullFile(201, 'p20.py', 'done', null, 'p20.py'));
        await Promise.resolve();
      });
    });
  });

  describe('F. Scratchpad regression', () => {
    it('operates purely locally without invoking backend folder/file APIs', async () => {
      const { result } = renderHook(() => useWorkspaceFiles());

      expect(result.current.isBackendProjectMode).toBe(false);
      expect(result.current.files.length).toBeGreaterThan(0);
      expect(mockWorkspaceService.listFolders).not.toHaveBeenCalled();
      expect(mockWorkspaceService.listFiles).not.toHaveBeenCalled();

      await act(async () => {
        await result.current.createFile('scratch.py', 'python');
        const createdFolder = await result.current.createFolder('nope', null);
        expect(createdFolder).toBeNull();
      });

      expect(mockWorkspaceService.createFile).not.toHaveBeenCalled();
      expect(mockWorkspaceService.createFolder).not.toHaveBeenCalled();
      expect(mockWorkspaceService.saveLocalProject).toHaveBeenCalled();
    });
  });

  describe('G. Fail-closed permission enforcement', () => {
    function makePerms(
      role: 'viewer' | 'editor' | 'owner',
      overrides: Partial<EffectiveProjectPermissions> = {}
    ): EffectiveProjectPermissions {
      return {
        ...deriveProjectPermissions({
          projectId: '10',
          projectSource: 'backend',
          resolutionStatus: 'resolved',
          role,
        }),
        ...overrides,
      };
    }

    it('blocks Viewer mutations (save, create, folder, rename, move, delete, upload, saveAs, retrySync) without invoking services and preserves unsaved content', async () => {
      const fSrc = makeFolder(1, 'src', null);
      const summary = makeSummary(101, 'main.py', null, 'main.py', 1);
      mockWorkspaceService.listFolders.mockResolvedValue([fSrc]);
      mockWorkspaceService.listFiles.mockResolvedValue([summary]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print("server")', null, 'main.py', 1)
      );

      const viewerPerms = makePerms('viewer');
      const onNotify = vi.fn();
      const { result } = renderHook(() =>
        useWorkspaceFiles({ projectId: '10', permissions: viewerPerms, onNotify })
      );

      await waitFor(() => {
        expect(result.current.isWorkspaceLoading).toBe(false);
        expect(result.current.activeFile?.contentLoaded).toBe(true);
      });

      // updateFileContent is also blocked for Viewer
      act(() => {
        result.current.updateFileContent('print("blocked")');
      });
      expect(result.current.activeFile?.content).toBe('print("server")');

      let saveOk = true;
      await act(async () => {
        saveOk = await result.current.saveFile({
          ...result.current.activeFile!,
          content: 'print("unsaved local buffer")',
        });
        await result.current.saveAllFiles();
        await result.current.retrySync();
        const createdFile = await result.current.createFile('new.py', 'python');
        expect(createdFile).toBeNull();
        const createdFolder = await result.current.createFolder('blocked-dir', null);
        expect(createdFolder).toBeNull();
        await result.current.renameFile('101', 'hacked.py');
        const moved = await result.current.moveFile('101', 1);
        expect(moved).toBeNull();
        result.current.requestDeleteFile('101');
        await result.current.uploadFiles([
          { name: 'upload.py', languageId: 'python', content: 'print(1)' },
        ]);
        await result.current.saveAsFile('copy.py');
      });

      expect(saveOk).toBe(false);
      expect(result.current.activeFile?.content).toBe('print("server")');
      expect(result.current.files).toHaveLength(1);
      expect(mockWorkspaceService.updateFile).not.toHaveBeenCalled();
      expect(mockWorkspaceService.createFile).not.toHaveBeenCalled();
      expect(mockWorkspaceService.createFolder).not.toHaveBeenCalled();
      expect(mockWorkspaceService.moveFile).not.toHaveBeenCalled();
      expect(mockWorkspaceService.deleteFile).not.toHaveBeenCalled();
      expect(onNotify).toHaveBeenCalledWith(
        'warning',
        expect.stringContaining('Read-only mode (Viewer)')
      );
    });

    it('fails closed when a supplied permissions object has missing/undefined capability flags', async () => {
      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([makeSummary(101, 'main.py')]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print(1)', null, 'main.py', 1)
      );

      const incompletePerms = makePerms('editor');
      delete (incompletePerms as unknown as Record<string, unknown>).canEditFiles;
      delete (incompletePerms as unknown as Record<string, unknown>).canCreateFiles;

      const { result } = renderHook(() =>
        useWorkspaceFiles({ projectId: '10', permissions: incompletePerms })
      );

      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      let saveResult = true;
      await act(async () => {
        saveResult = await result.current.saveFile({
          ...result.current.activeFile!,
          content: 'edited',
        });
        const created = await result.current.createFile('a.py', 'python');
        expect(created).toBeNull();
      });

      expect(saveResult).toBe(false);
      expect(mockWorkspaceService.updateFile).not.toHaveBeenCalled();
      expect(mockWorkspaceService.createFile).not.toHaveBeenCalled();
    });

    it('allows Editor and Owner operations when permissions permit them', async () => {
      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([makeSummary(101, 'main.py')]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print(1)', null, 'main.py', 1)
      );
      mockWorkspaceService.updateFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print(2)', null, 'main.py', 2)
      );
      mockWorkspaceService.createFolder.mockResolvedValue(makeFolder(2, 'utils', null));

      const editorPerms = makePerms('editor');
      const { result } = renderHook(() =>
        useWorkspaceFiles({ projectId: '10', permissions: editorPerms })
      );

      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      act(() => {
        result.current.updateFileContent('print(2)');
      });
      expect(result.current.activeFile?.content).toBe('print(2)');

      let saved = false;
      await act(async () => {
        saved = await result.current.saveFile();
        const folder = await result.current.createFolder('utils', null);
        expect(folder?.id).toBe(2);
      });

      expect(saved).toBe(true);
      expect(mockWorkspaceService.updateFile).toHaveBeenCalledTimes(1);
      expect(mockWorkspaceService.createFolder).toHaveBeenCalledTimes(1);
    });

    it('unblocks folder and file mutations after permissions transition from loading to owner, and re-enforces viewer restrictions', async () => {
      const fSrc = makeFolder(1, 'src', null);
      const fUtils = makeFolder(2, 'utils', null);
      const fUtilsRenamed = makeFolder(2, 'helpers', null);
      const summary = makeSummary(101, 'main.py', null, 'main.py', 1);

      mockWorkspaceService.listFolders.mockResolvedValue([fSrc]);
      mockWorkspaceService.listFiles.mockResolvedValue([summary]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print(1)', null, 'main.py', 1)
      );
      mockWorkspaceService.createFolder.mockResolvedValue(fUtils);
      mockWorkspaceService.renameFolder.mockResolvedValue(fUtilsRenamed);
      mockWorkspaceService.moveFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print(1)', 1, 'src/main.py', 2)
      );
      mockWorkspaceService.deleteFolder.mockResolvedValue(undefined);

      const loadingPerms = deriveProjectPermissions({
        projectId: '10',
        projectSource: 'backend',
        resolutionStatus: 'loading',
        role: null,
      });

      const { result, rerender } = renderHook(
        ({ perms }: { perms: EffectiveProjectPermissions }) =>
          useWorkspaceFiles({ projectId: '10', permissions: perms }),
        { initialProps: { perms: loadingPerms } }
      );

      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      // While loading, folder creation is blocked
      await act(async () => {
        const blocked = await result.current.createFolder('utils', null);
        expect(blocked).toBeNull();
      });
      expect(mockWorkspaceService.createFolder).not.toHaveBeenCalled();

      // Transition to Owner: callbacks must refresh and succeed
      rerender({ perms: makePerms('owner') });

      await act(async () => {
        const created = await result.current.createFolder('utils', null);
        expect(created?.id).toBe(2);
      });

      await act(async () => {
        const renamed = await result.current.renameFolder(2, 'helpers');
        expect(renamed?.name).toBe('helpers');
      });

      await act(async () => {
        const moved = await result.current.moveFile('101', 1);
        expect(moved?.folderId).toBe(1);
      });

      await act(async () => {
        const deleted = await result.current.deleteFolder(2);
        expect(deleted).toBe(true);
      });

      expect(mockWorkspaceService.createFolder).toHaveBeenCalledTimes(1);
      expect(mockWorkspaceService.renameFolder).toHaveBeenCalledTimes(1);
      expect(mockWorkspaceService.moveFile).toHaveBeenCalledTimes(1);
      expect(mockWorkspaceService.deleteFolder).toHaveBeenCalledTimes(1);

      // Transition to Viewer: restrictions must be enforced immediately
      rerender({ perms: makePerms('viewer') });

      await act(async () => {
        expect(await result.current.createFolder('blocked', null)).toBeNull();
        expect(await result.current.renameFolder(1, 'src2')).toBeNull();
        expect(await result.current.moveFile('101', null)).toBeNull();
        expect(await result.current.deleteFolder(1)).toBe(false);
      });

      expect(mockWorkspaceService.createFolder).toHaveBeenCalledTimes(1);
      expect(mockWorkspaceService.renameFolder).toHaveBeenCalledTimes(1);
      expect(mockWorkspaceService.moveFile).toHaveBeenCalledTimes(1);
      expect(mockWorkspaceService.deleteFolder).toHaveBeenCalledTimes(1);
    });

    it('preserves backward compatibility when permissions is undefined', async () => {
      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([makeSummary(101, 'main.py')]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print(1)', null, 'main.py', 1)
      );
      mockWorkspaceService.createFolder.mockResolvedValue(makeFolder(2, 'utils', null));

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      await act(async () => {
        const created = await result.current.createFolder('utils', null);
        expect(created?.id).toBe(2);
      });
      expect(mockWorkspaceService.createFolder).toHaveBeenCalledTimes(1);
    });
  });

  describe('BUG-0019 Upload content persistence and batch result', () => {
    it('persists exact uploaded content (including empty string) to backend and returns UploadFilesBatchResult', async () => {
      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockResolvedValue([makeSummary(101, 'main.py')]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print(1)', null, 'main.py', 1)
      );
      mockWorkspaceService.createFile.mockImplementation(
        async (_pid: string, payload: { name: string; language: string; content?: string }) => ({
          id: payload.name === 'empty.py' ? 103 : 102,
          name: payload.name,
          file_path: payload.name,
          language: payload.language,
          content: payload.content ?? '',
          version: 1,
          project_id: 10,
          folder_id: null,
          created_at: '2026-12-20T00:00:00Z',
          updated_at: '2026-12-20T00:00:00Z',
        })
      );

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      let batchResult!: { uploaded: Array<{ name: string; content: string }>; failed: Array<{ name: string; error: string }> };
      await act(async () => {
        batchResult = (await result.current.uploadFiles([
          { name: 'custom.py', languageId: 'python', content: 'print("from upload")' },
          { name: 'empty.py', languageId: 'python', content: '' },
        ])) as unknown as typeof batchResult;
      });

      expect(mockWorkspaceService.createFile).toHaveBeenNthCalledWith(
        1,
        '10',
        expect.objectContaining({
          name: 'custom.py',
          language: 'python',
          content: 'print("from upload")',
        }),
        'token-user-7'
      );
      expect(mockWorkspaceService.createFile).toHaveBeenNthCalledWith(
        2,
        '10',
        expect.objectContaining({
          name: 'empty.py',
          language: 'python',
          content: '',
        }),
        'token-user-7'
      );
      expect(batchResult.failed).toEqual([]);
      expect(batchResult.uploaded.map((f) => f.name)).toEqual(['custom.py', 'empty.py']);
      expect(result.current.files.find((f) => f.name === 'empty.py')?.content).toBe('');
    });
  });

  describe('BUG-0026 Folder-scoped unique filenames', () => {
    it('allows same filename in distinct folders while deduplicating same-folder siblings', async () => {
      const { createUniqueFileName } = await import('../../utils/workspace');
      const existing = [
        {
          id: '101',
          name: 'main.py',
          folderId: null,
          languageId: 'python' as const,
          content: '',
          savedContent: '',
          compilerVersion: 'Python 3.13',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: '102',
          name: 'helper.py',
          folderId: 2,
          languageId: 'python' as const,
          content: '',
          savedContent: '',
          compilerVersion: 'Python 3.13',
          createdAt: 1,
          updatedAt: 1,
        },
      ];

      expect(createUniqueFileName('main.py', 'python', existing, 1)).toBe('main.py');
      expect(createUniqueFileName('main.py', 'python', existing, null)).toBe('main_2.py');
      expect(createUniqueFileName('helper.py', 'python', existing, 2)).toBe('helper_2.py');

      mockWorkspaceService.listFolders.mockResolvedValue([makeFolder(1, 'src', null)]);
      mockWorkspaceService.listFiles.mockResolvedValue([makeSummary(101, 'main.py', null, 'main.py', 1)]);
      mockWorkspaceService.getFile.mockResolvedValue(
        makeFullFile(101, 'main.py', 'print(1)', null, 'main.py', 1)
      );
      mockWorkspaceService.createFile.mockResolvedValue(
        makeFullFile(103, 'main.py', '# starter', 1, 'src/main.py', 1)
      );

      const { result } = renderHook(() => useWorkspaceFiles({ projectId: '10' }));
      await waitFor(() => expect(result.current.activeFile?.contentLoaded).toBe(true));

      await act(async () => {
        await result.current.createFile('main.py', 'python', 1);
      });

      expect(mockWorkspaceService.createFile).toHaveBeenCalledWith(
        '10',
        expect.objectContaining({ name: 'main.py', folder_id: 1 }),
        'token-user-7'
      );
    });
  });

  describe('I. BUG-0036 Unique local file IDs', () => {
    it('generates distinct local file IDs when created within the same millisecond', async () => {
      const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(1700000000100);
      try {
        const { result } = renderHook(() => useWorkspaceFiles());

        let first: { id: string } | null = null;
        let second: { id: string } | null = null;
        let imported: { id: string } | null = null;
        await act(async () => {
          first = await result.current.createFile('dupA.py', 'python');
          second = await result.current.createFile('dupB.py', 'python');
          imported = await result.current.openLocalFile('dupC.py', 'print(3)');
        });

        expect(first).not.toBeNull();
        expect(second).not.toBeNull();
        expect(imported).not.toBeNull();
        expect(new Set([first!.id, second!.id, imported!.id]).size).toBe(3);
      } finally {
        dateNowSpy.mockRestore();
      }
    });
  });

  describe('J. BUG-0027 Pure openTabIds state updaters', () => {
    it('closes consecutive active tabs cleanly under StrictMode without leaving dangling activeFileId', async () => {
      const { result } = renderHook(() => useWorkspaceFiles(), {
        wrapper: ({ children }) => createElement(StrictMode, null, children),
      });

      let fileA: { id: string } | null = null;
      let fileB: { id: string } | null = null;
      await act(async () => {
        fileA = await result.current.createFile('tabA.py', 'python');
        fileB = await result.current.createFile('tabB.c', 'c');
      });

      expect(fileA!.id).not.toBe(fileB!.id);
      expect(result.current.openTabs.length).toBeGreaterThanOrEqual(3);
      expect(result.current.activeFile?.id).toBe(fileB!.id);

      act(() => {
        result.current.requestCloseTab(fileB!.id);
        result.current.requestCloseTab(fileA!.id);
      });

      expect(result.current.openTabs.some((t) => t.id === fileB!.id)).toBe(false);
      expect(result.current.openTabs.some((t) => t.id === fileA!.id)).toBe(false);
      expect(result.current.activeFile).not.toBeNull();
      expect(result.current.activeFile?.id).not.toBe(fileA!.id);
      expect(result.current.activeFile?.id).not.toBe(fileB!.id);
    });
  });

  describe('K. BUG-0029 Debounced localStorage persistence', () => {
    it('batches rapid updateFileContent edits into one debounced saveLocalProject write and flushes on unmount', () => {
      vi.useFakeTimers();
      try {
        const { result, unmount } = renderHook(() => useWorkspaceFiles());
        mockWorkspaceService.saveLocalProject.mockClear();

        act(() => {
          result.current.updateFileContent('int x = 1;');
          result.current.updateFileContent('int x = 12;');
          result.current.updateFileContent('int x = 123;');
          result.current.updateFileContent('int x = 1234;');
          result.current.updateFileContent('int x = 12345;');
        });

        expect(mockWorkspaceService.saveLocalProject).not.toHaveBeenCalled();

        act(() => {
          vi.advanceTimersByTime(350);
        });

        expect(mockWorkspaceService.saveLocalProject).toHaveBeenCalledTimes(1);

        mockWorkspaceService.saveLocalProject.mockClear();
        act(() => {
          result.current.updateFileContent('int y = 99;');
        });
        expect(mockWorkspaceService.saveLocalProject).not.toHaveBeenCalled();

        unmount();
        expect(mockWorkspaceService.saveLocalProject).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('L. BUG-0037 Local saveFile stale savedContent snapshot', () => {
    it('sets savedContent to target.content rather than newer f.content when edited before state commit', async () => {
      const { result } = renderHook(() => useWorkspaceFiles());

      act(() => {
        result.current.updateFileContent('int main() { return 1; }');
      });

      const snapshotToSave = result.current.activeFile!;
      expect(snapshotToSave.content).toBe('int main() { return 1; }');
      mockWorkspaceService.saveLocalProject.mockClear();

      await act(async () => {
        result.current.updateFileContent('int main() { return 2; }');
        await result.current.saveFile(snapshotToSave);
      });

      expect(mockWorkspaceService.saveLocalProject).toHaveBeenCalledTimes(1);
      expect(mockWorkspaceService.saveLocalProject.mock.calls[0][0]).toContainEqual(
        expect.objectContaining({
          id: snapshotToSave.id,
          content: snapshotToSave.content,
          savedContent: snapshotToSave.content,
        })
      );
      expect(result.current.activeFile?.content).toBe('int main() { return 2; }');
      expect(result.current.activeFile?.savedContent).toBe('int main() { return 1; }');
      expect(result.current.saveStatus).toBe('unsaved');
    });
  });

  describe('M. BUG-0028 Monaco model disposal on project switch and unmount', () => {
    it('disposes tracked project Monaco models when switching projectId and on unmount', async () => {
      mockWorkspaceService.listFolders.mockResolvedValue([]);
      mockWorkspaceService.listFiles.mockImplementation(async (pid) => {
        if (String(pid) === '10') {
          return [makeSummary(101, 'alpha.py'), makeSummary(102, 'beta.py')];
        }
        return [makeSummary(201, 'gamma.py')];
      });
      mockWorkspaceService.getFile.mockImplementation(async (_pid, fid) =>
        makeFullFile(Number(fid), `file-${fid}.py`, `print(${fid})`)
      );

      const { result, rerender, unmount } = renderHook(
        ({ pid }: { pid: string }) => useWorkspaceFiles({ projectId: pid }),
        { initialProps: { pid: '10' } }
      );

      await waitFor(() => expect(result.current.isWorkspaceLoading).toBe(false));
      expect(result.current.files.map((f) => f.id)).toEqual(['101', '102']);

      mockDisposeMonacoModel.mockClear();

      rerender({ pid: '20' });
      await waitFor(() => expect(result.current.files.map((f) => f.id)).toEqual(['201']));

      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('101');
      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('split-101');
      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('102');
      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('split-102');

      mockDisposeMonacoModel.mockClear();
      unmount();

      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('201');
      expect(mockDisposeMonacoModel).toHaveBeenCalledWith('split-201');
    });
  });
});
