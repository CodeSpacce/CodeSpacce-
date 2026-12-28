import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  apiBlobRequest,
  apiRequest,
  isAbortApiError,
  registerAuthSessionBridge,
} from '../client';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: body === null ? {} : { 'Content-Type': 'application/json' },
  });
}

describe('apiRequest automatic 401 recovery', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    registerAuthSessionBridge(null);
  });

  afterEach(() => {
    registerAuthSessionBridge(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('refreshes once on 401 and retries with the new Bearer token', async () => {
    const refreshAccessToken = vi.fn(async () => 'fresh-token');
    registerAuthSessionBridge({
      refreshAccessToken,
      getSessionEpoch: () => 1,
    });

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ detail: 'Token expired.' }, 401))
      .mockResolvedValueOnce(jsonResponse({ id: 10, name: 'Demo' }, 200));

    const result = await apiRequest<{ id: number; name: string }>('/projects/10', {
      method: 'GET',
      retryOnUnauthorized: true,
      headers: { Authorization: 'Bearer stale-token' },
    });

    expect(result).toEqual({ id: 10, name: 'Demo' });
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const firstHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    const secondHeaders = new Headers(fetchMock.mock.calls[1]?.[1]?.headers);
    expect(firstHeaders.get('Authorization')).toBe('Bearer stale-token');
    expect(secondHeaders.get('Authorization')).toBe('Bearer fresh-token');
  });

  it('does not refresh again if the retried request also returns 401', async () => {
    const refreshAccessToken = vi.fn(async () => 'fresh-token');
    registerAuthSessionBridge({
      refreshAccessToken,
      getSessionEpoch: () => 1,
    });

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ detail: 'Expired' }, 401))
      .mockResolvedValueOnce(jsonResponse({ detail: 'Still unauthorized' }, 401));

    await expect(
      apiRequest('/projects', {
        method: 'GET',
        retryOnUnauthorized: true,
        headers: { Authorization: 'Bearer stale-token' },
      })
    ).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Still unauthorized',
    });

    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares a single in-flight refresh across concurrent 401 requests', async () => {
    const deferredRefresh = createDeferred<string | null>();
    let refreshCalls = 0;
    let inFlight: Promise<string | null> | null = null;

    registerAuthSessionBridge({
      refreshAccessToken: () => {
        if (!inFlight) {
          refreshCalls += 1;
          inFlight = deferredRefresh.promise;
        }
        return inFlight;
      },
      getSessionEpoch: () => 1,
    });

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ detail: 'Expired' }, 401))
      .mockResolvedValueOnce(jsonResponse({ detail: 'Expired' }, 401))
      .mockResolvedValueOnce(jsonResponse([{ id: 1 }], 200))
      .mockResolvedValueOnce(jsonResponse([{ id: 2 }], 200));

    const p1 = apiRequest('/projects/1/folders', {
      method: 'GET',
      retryOnUnauthorized: true,
      headers: { Authorization: 'Bearer old' },
    });
    const p2 = apiRequest('/projects/1/files', {
      method: 'GET',
      retryOnUnauthorized: true,
      headers: { Authorization: 'Bearer old' },
    });

    await Promise.resolve();
    deferredRefresh.resolve('shared-new-token');

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual([{ id: 1 }]);
    expect(r2).toEqual([{ id: 2 }]);
    expect(refreshCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each([403, 404, 409, 413, 422, 429, 500])(
    'never triggers refresh for HTTP %i responses',
    async (status) => {
      const refreshAccessToken = vi.fn(async () => 'fresh-token');
      registerAuthSessionBridge({
        refreshAccessToken,
        getSessionEpoch: () => 1,
      });

      fetchMock.mockResolvedValueOnce(jsonResponse({ detail: `Error ${status}` }, status));

      await expect(
        apiRequest('/projects/1', {
          method: 'GET',
          retryOnUnauthorized: true,
          headers: { Authorization: 'Bearer token' },
        })
      ).rejects.toBeInstanceOf(ApiClientError);

      expect(refreshAccessToken).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it('never recursively refreshes authentication endpoints', async () => {
    const refreshAccessToken = vi.fn(async () => 'fresh-token');
    registerAuthSessionBridge({
      refreshAccessToken,
      getSessionEpoch: () => 1,
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Invalid refresh cookie' }, 401));

    await expect(
      apiRequest('/auth/refresh', {
        method: 'POST',
        retryOnUnauthorized: true,
      })
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });

    expect(refreshAccessToken).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aborts retry if logout occurs while refresh is pending', async () => {
    const deferredRefresh = createDeferred<string | null>();
    const refreshAccessToken = vi.fn(() => deferredRefresh.promise);
    let epoch = 1;

    registerAuthSessionBridge({
      refreshAccessToken,
      getSessionEpoch: () => epoch,
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Expired' }, 401));

    const requestPromise = apiRequest('/projects', {
      method: 'GET',
      retryOnUnauthorized: true,
      headers: { Authorization: 'Bearer old-token' },
    });

    await vi.waitFor(() => expect(refreshAccessToken).toHaveBeenCalledTimes(1));
    epoch += 1; // Simulate logout invalidating session epoch
    deferredRefresh.resolve('token-from-cancelled-session');

    await expect(requestPromise).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aborts retry if account switching occurs while refresh is pending', async () => {
    const deferredRefresh = createDeferred<string | null>();
    const refreshAccessToken = vi.fn(() => deferredRefresh.promise);
    let epoch = 2;

    registerAuthSessionBridge({
      refreshAccessToken,
      getSessionEpoch: () => epoch,
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Expired' }, 401));

    const requestPromise = apiRequest('/projects/10/files/5', {
      method: 'PATCH',
      retryOnUnauthorized: true,
      headers: { Authorization: 'Bearer user-a-token' },
      body: JSON.stringify({ content: 'user-a-edit', expected_version: 1 }),
    });

    await vi.waitFor(() => expect(refreshAccessToken).toHaveBeenCalledTimes(1));
    epoch = 3; // Simulate User B signing in
    deferredRefresh.resolve('user-b-token');

    await expect(requestPromise).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('preserves original 401 ApiClientError when refresh fails', async () => {
    const refreshAccessToken = vi.fn(async () => null);
    registerAuthSessionBridge({
      refreshAccessToken,
      getSessionEpoch: () => 1,
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Session expired.' }, 401));

    await expect(
      apiRequest('/projects', {
        method: 'GET',
        retryOnUnauthorized: true,
        headers: { Authorization: 'Bearer stale' },
      })
    ).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Session expired.',
    });

    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aborts with TIMEOUT when custom timeoutMs elapses', async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted.', 'AbortError'));
            });
          })
      );

      const pending = apiRequest('/projects/1/files/2', {
        method: 'GET',
        timeoutMs: 2500,
      });
      const expectation = expect(pending).rejects.toMatchObject({
        status: 0,
        code: 'TIMEOUT',
      });

      await vi.advanceTimersByTimeAsync(2500);
      await expectation;
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves custom timeoutMs on the 401 retry attempt after token refresh', async () => {
    vi.useFakeTimers();
    try {
      const refreshAccessToken = vi.fn(async () => 'fresh-token');
      registerAuthSessionBridge({
        refreshAccessToken,
        getSessionEpoch: () => 1,
      });

      fetchMock
        .mockResolvedValueOnce(jsonResponse({ detail: 'Expired' }, 401))
        .mockImplementationOnce(
          (_input, init) =>
            new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                reject(new DOMException('The operation was aborted.', 'AbortError'));
              });
            })
        );

      const pending = apiRequest('/projects/1/files/2', {
        method: 'PATCH',
        retryOnUnauthorized: true,
        timeoutMs: 4200,
        headers: { Authorization: 'Bearer stale' },
      });
      const expectation = expect(pending).rejects.toMatchObject({
        status: 0,
        code: 'TIMEOUT',
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(refreshAccessToken).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Should not time out before 4200ms (proving 4200ms applies to the retry attempt)
      await vi.advanceTimersByTimeAsync(4100);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(100);
      await expectation;
    } finally {
      vi.useRealTimers();
    }
  });

  it('handles 204 No Content without attempting JSON parsing', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await apiRequest<null>('/projects/10', { method: 'DELETE' });
    expect(result).toBeNull();
  });

  it('parses Retry-After integer and HTTP-date headers and preserves 409 conflict metadata', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'Too many requests' }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '45',
          },
        })
      );
      await expect(apiRequest('/projects')).rejects.toMatchObject({
        status: 429,
        code: 'RATE_LIMITED',
        retryAfterSeconds: 45,
      });

      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'Too many requests' }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': 'Thu, 01 Jan 2026 00:01:00 GMT',
          },
        })
      );
      await expect(apiRequest('/projects')).rejects.toMatchObject({
        status: 429,
        code: 'RATE_LIMITED',
        retryAfterSeconds: 60,
      });

      const conflict = {
        file_id: 9,
        expected_version: 2,
        current_version: 3,
        current_updated_at: '2026-01-01T00:00:00Z',
      };
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ detail: 'Version conflict', conflict }, 409)
      );
      await expect(apiRequest('/projects/1/files/9', { method: 'PATCH' })).rejects.toMatchObject({
        status: 409,
        code: 'CONFLICT',
        conflict,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts in-flight fetch on external signal without classifying as TIMEOUT or NETWORK_ERROR', async () => {
    const externalController = new AbortController();
    fetchMock.mockImplementationOnce(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        })
    );

    const pending = apiRequest('/projects/1/files', {
      method: 'GET',
      signal: externalController.signal,
    });

    externalController.abort();

    let caught: unknown;
    try {
      await pending;
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiClientError);
    expect(isAbortApiError(caught)).toBe(true);
    expect(caught).toMatchObject({
      status: 0,
      code: 'ABORTED',
    });
  });

  it('rejects immediately on already-aborted signal and never triggers 401 retry when cancelled', async () => {
    const preAborted = new AbortController();
    preAborted.abort();

    await expect(
      apiRequest('/projects', { method: 'GET', signal: preAborted.signal })
    ).rejects.toMatchObject({ status: 0, code: 'ABORTED' });
    expect(fetchMock).not.toHaveBeenCalled();

    // Cancelled during pending 401 refresh must not retry
    const deferredRefresh = createDeferred<string | null>();
    const refreshAccessToken = vi.fn(() => deferredRefresh.promise);
    registerAuthSessionBridge({
      refreshAccessToken,
      getSessionEpoch: () => 1,
    });
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Expired' }, 401));

    const midController = new AbortController();
    const pending = apiRequest('/projects', {
      method: 'GET',
      retryOnUnauthorized: true,
      signal: midController.signal,
      headers: { Authorization: 'Bearer stale' },
    });

    await vi.waitFor(() => expect(refreshAccessToken).toHaveBeenCalledTimes(1));
    midController.abort();
    deferredRefresh.resolve('fresh-token');

    await expect(pending).rejects.toMatchObject({ status: 0, code: 'ABORTED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('apiRequest safe GET-only transient retries', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    registerAuthSessionBridge(null);
  });

  afterEach(() => {
    registerAuthSessionBridge(null);
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('retries GET once after NETWORK_ERROR or TIMEOUT and succeeds without triggering token refresh', async () => {
    vi.useFakeTimers();
    const refreshAccessToken = vi.fn(async () => 'fresh-token');
    registerAuthSessionBridge({
      refreshAccessToken,
      getSessionEpoch: () => 1,
    });

    // NETWORK_ERROR -> 200
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse({ ok: 'net' }, 200));

    const netPromise = apiRequest<{ ok: string }>('/projects', {
      method: 'GET',
      retryTransientGet: true,
      retryOnUnauthorized: true,
    });
    await vi.advanceTimersByTimeAsync(250);
    await expect(netPromise).resolves.toEqual({ ok: 'net' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refreshAccessToken).not.toHaveBeenCalled();

    // TIMEOUT -> 200
    fetchMock.mockReset();
    fetchMock
      .mockImplementationOnce(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          })
      )
      .mockResolvedValueOnce(jsonResponse({ ok: 'timeout' }, 200));

    const timeoutPromise = apiRequest<{ ok: string }>('/projects/1/files', {
      method: 'GET',
      timeoutMs: 1000,
      retryTransientGet: true,
    });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(250);
    await expect(timeoutPromise).resolves.toEqual({ ok: 'timeout' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('makes at most two attempts when GET fails twice and does not retry without retryTransientGet', async () => {
    vi.useFakeTimers();

    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed 1'))
      .mockRejectedValueOnce(new TypeError('Failed 2'));

    const doubleFail = apiRequest('/projects', {
      method: 'GET',
      retryTransientGet: true,
    });
    const doubleFailExp = expect(doubleFail).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });
    await vi.advanceTimersByTimeAsync(250);
    await doubleFailExp;
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Without retryTransientGet -> 1 attempt only
    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed once'));
    await expect(apiRequest('/projects', { method: 'GET' })).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['POST', 'PATCH', 'PUT', 'DELETE'] as const)(
    'never retries %s requests even when retryTransientGet is true',
    async (method) => {
      fetchMock.mockRejectedValueOnce(new TypeError('Network drop'));

      await expect(
        apiRequest('/projects/1/files', {
          method,
          retryTransientGet: true,
        })
      ).rejects.toMatchObject({
        status: 0,
        code: 'NETWORK_ERROR',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it('does not retry HTTP 4xx/5xx responses via retryTransientGet', async () => {
    for (const status of [400, 404, 409, 500, 503]) {
      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce(jsonResponse({ detail: `Err ${status}` }, status));

      await expect(
        apiRequest('/projects', { method: 'GET', retryTransientGet: true })
      ).rejects.toMatchObject({ status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('cancels immediately if aborted during backoff and handles abort on second attempt', async () => {
    vi.useFakeTimers();

    // Abort during 250ms backoff
    const ctrl1 = new AbortController();
    fetchMock.mockRejectedValueOnce(new TypeError('Network drop'));

    const p1 = apiRequest('/projects', {
      method: 'GET',
      retryTransientGet: true,
      signal: ctrl1.signal,
    });
    const exp1 = expect(p1).rejects.toMatchObject({ status: 0, code: 'ABORTED' });

    await vi.advanceTimersByTimeAsync(100);
    ctrl1.abort();
    await vi.advanceTimersByTimeAsync(200);
    await exp1;
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Abort during second attempt
    fetchMock.mockReset();
    const ctrl2 = new AbortController();
    fetchMock
      .mockRejectedValueOnce(new TypeError('Network drop'))
      .mockImplementationOnce(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          })
      );

    const p2 = apiRequest('/projects', {
      method: 'GET',
      retryTransientGet: true,
      signal: ctrl2.signal,
    });
    const exp2 = expect(p2).rejects.toMatchObject({ status: 0, code: 'ABORTED' });

    await vi.advanceTimersByTimeAsync(250);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    ctrl2.abort();
    await exp2;
  });

  it('aborts transient retry if session epoch changes during backoff', async () => {
    vi.useFakeTimers();
    let epoch = 1;
    registerAuthSessionBridge({
      refreshAccessToken: vi.fn(async () => 'tok'),
      getSessionEpoch: () => epoch,
    });

    fetchMock.mockRejectedValueOnce(new TypeError('Network drop'));

    const pending = apiRequest('/projects', {
      method: 'GET',
      retryTransientGet: true,
    });
    const exp = expect(pending).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });

    await vi.advanceTimersByTimeAsync(100);
    epoch = 2; // Account switch or logout during backoff
    await vi.advanceTimersByTimeAsync(200);
    await exp;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('apiBlobRequest', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8000');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('returns blob and extracts quoted, UTF-8, and path-sanitized Content-Disposition filenames', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('zip-bytes', {
        status: 200,
        headers: { 'Content-Disposition': 'attachment; filename="project-export.zip"' },
      })
    );
    const quoted = await apiBlobRequest('/projects/1/export');
    expect(quoted.filename).toBe('project-export.zip');
    expect(quoted.blob).toBeInstanceOf(Blob);

    fetchMock.mockResolvedValueOnce(
      new Response('zip-bytes', {
        status: 200,
        headers: { 'Content-Disposition': "attachment; filename*=UTF-8''my%20repo.zip" },
      })
    );
    const utf8 = await apiBlobRequest('/projects/1/export');
    expect(utf8.filename).toBe('my repo.zip');

    fetchMock.mockResolvedValueOnce(
      new Response('zip-bytes', {
        status: 200,
        headers: { 'Content-Disposition': 'attachment; filename="../../evil.zip"' },
      })
    );
    const traversal = await apiBlobRequest('/projects/1/export');
    expect(traversal.filename).toBe('evil.zip');

    fetchMock.mockResolvedValueOnce(
      new Response('zip-bytes', {
        status: 200,
        headers: { 'Content-Disposition': 'attachment; filename=".."' },
      })
    );
    const dotDot = await apiBlobRequest('/projects/1/export');
    expect(dotDot.filename).toBeNull();
  });

  it('maps non-OK JSON responses including 401, 403, 404, 409, and 429 with Retry-After', async () => {
    const cases: Array<[number, string]> = [
      [401, 'UNAUTHORIZED'],
      [403, 'FORBIDDEN'],
      [404, 'NOT_FOUND'],
      [409, 'CONFLICT'],
    ];

    for (const [status, code] of cases) {
      fetchMock.mockResolvedValueOnce(jsonResponse({ detail: `Err ${status}` }, status));
      await expect(apiBlobRequest('/projects/1/export')).rejects.toMatchObject({
        status,
        code,
        message: `Err ${status}`,
      });
    }

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: 'Slow down' }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': '30',
        },
      })
    );
    await expect(apiBlobRequest('/projects/1/export')).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSeconds: 30,
    });
  });

  it('maps timeout, network failure, and unconfigured API base URL', async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementationOnce(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted.', 'AbortError'));
            });
          })
      );

      const pending = apiBlobRequest('/projects/1/export', { timeoutMs: 1200 });
      const expectation = expect(pending).rejects.toMatchObject({
        status: 0,
        code: 'TIMEOUT',
      });
      await vi.advanceTimersByTimeAsync(1200);
      await expectation;
    } finally {
      vi.useRealTimers();
    }

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(apiBlobRequest('/projects/1/export')).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });

    vi.stubEnv('VITE_API_BASE_URL', '');
    await expect(apiBlobRequest('/projects/1/export')).rejects.toMatchObject({
      status: 0,
      code: 'NOT_CONFIGURED',
    });
  });
});
