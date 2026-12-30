import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockApiRequest = vi.hoisted(() => vi.fn());
const mockApiRequestWithMeta = vi.hoisted(() => vi.fn());

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client');
  return {
    ...actual,
    apiRequest: mockApiRequest,
    apiRequestWithMeta: mockApiRequestWithMeta,
  };
});

import {
  WORKSPACE_CONTENT_TIMEOUT_MS,
  WORKSPACE_TREE_TIMEOUT_MS,
  workspaceService,
} from '../workspaceService';

describe('workspaceService timeout and auth retry configuration', () => {
  beforeEach(() => {
    mockApiRequest.mockReset();
    mockApiRequest.mockResolvedValue({});
    mockApiRequestWithMeta.mockReset();
    mockApiRequestWithMeta.mockResolvedValue({ data: [], totalCount: 0 });
  });

  it('uses 45s content timeout and retryOnUnauthorized for getFile, createFile, and updateFile', async () => {
    await workspaceService.getFile(10, 20, 'tok');
    expect(mockApiRequest).toHaveBeenLastCalledWith(
      '/projects/10/files/20',
      expect.objectContaining({
        method: 'GET',
        retryOnUnauthorized: true,
        retryTransientGet: true,
        timeoutMs: WORKSPACE_CONTENT_TIMEOUT_MS,
      })
    );
    expect(WORKSPACE_CONTENT_TIMEOUT_MS).toBe(45_000);

    await workspaceService.createFile(
      10,
      { name: 'main.py', language: 'python', content: 'print(1)' },
      'tok'
    );
    expect(mockApiRequest).toHaveBeenLastCalledWith(
      '/projects/10/files',
      expect.objectContaining({
        method: 'POST',
        retryOnUnauthorized: true,
        timeoutMs: 45_000,
      })
    );

    await workspaceService.updateFile(
      10,
      20,
      { content: 'print(2)', expected_version: 1 },
      'tok'
    );
    expect(mockApiRequest).toHaveBeenLastCalledWith(
      '/projects/10/files/20',
      expect.objectContaining({
        method: 'PATCH',
        retryOnUnauthorized: true,
        timeoutMs: 45_000,
      })
    );
  });

  it('uses 30s tree timeout and retryOnUnauthorized for listFolders, listFiles, and deleteFolder', async () => {
    await workspaceService.listFolders(10, 'tok');
    expect(mockApiRequestWithMeta).toHaveBeenLastCalledWith(
      '/projects/10/folders?limit=200&offset=0',
      expect.objectContaining({
        method: 'GET',
        retryOnUnauthorized: true,
        retryTransientGet: true,
        timeoutMs: WORKSPACE_TREE_TIMEOUT_MS,
      })
    );
    expect(WORKSPACE_TREE_TIMEOUT_MS).toBe(30_000);

    await workspaceService.listFiles(10, 'tok');
    expect(mockApiRequestWithMeta).toHaveBeenLastCalledWith(
      '/projects/10/files?limit=200&offset=0',
      expect.objectContaining({
        method: 'GET',
        retryOnUnauthorized: true,
        retryTransientGet: true,
        timeoutMs: 30_000,
      })
    );

    await workspaceService.deleteFolder(10, 5, 'tok');
    expect(mockApiRequest).toHaveBeenLastCalledWith(
      '/projects/10/folders/5',
      expect.objectContaining({
        method: 'DELETE',
        retryOnUnauthorized: true,
        timeoutMs: 30_000,
      })
    );
  });

  it('keeps default timeout and retryOnUnauthorized for metadata operations', async () => {
    await workspaceService.createFolder(10, { name: 'src', parent_folder_id: null }, 'tok');
    expect(mockApiRequest).toHaveBeenLastCalledWith(
      '/projects/10/folders',
      expect.objectContaining({
        method: 'POST',
        retryOnUnauthorized: true,
      })
    );
    expect(mockApiRequest.mock.calls[0]?.[1]?.timeoutMs).toBeUndefined();

    await workspaceService.renameFolder(10, 5, { name: 'app' }, 'tok');
    expect(mockApiRequest).toHaveBeenLastCalledWith(
      '/projects/10/folders/5',
      expect.objectContaining({
        method: 'PATCH',
        retryOnUnauthorized: true,
      })
    );
    expect(mockApiRequest.mock.calls[1]?.[1]?.timeoutMs).toBeUndefined();

    await workspaceService.moveFile(10, 20, { folder_id: 5 }, 'tok');
    expect(mockApiRequest).toHaveBeenLastCalledWith(
      '/projects/10/files/20/move',
      expect.objectContaining({
        method: 'PATCH',
        retryOnUnauthorized: true,
      })
    );
    expect(mockApiRequest.mock.calls[2]?.[1]?.timeoutMs).toBeUndefined();

    await workspaceService.deleteFile(10, 20, 'tok');
    expect(mockApiRequest).toHaveBeenLastCalledWith(
      '/projects/10/files/20',
      expect.objectContaining({
        method: 'DELETE',
        retryOnUnauthorized: true,
      })
    );
    expect(mockApiRequest.mock.calls[3]?.[1]?.timeoutMs).toBeUndefined();
  });
});
