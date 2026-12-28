import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSessionBridge } from '../../api/client';
import type { BackendTokenResponse } from '../../types/auth';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const bridgeHolder = vi.hoisted(() => ({
  bridge: null as AuthSessionBridge | null,
}));

const mockAuthService = vi.hoisted(() => ({
  isBackendConfigured: vi.fn(() => true),
  refreshSession: vi.fn(),
  logout: vi.fn(),
}));

vi.mock('../../api/client', async () => {
  const actual = await vi.importActual<typeof import('../../api/client')>('../../api/client');
  return {
    ...actual,
    isApiConfigured: () => true,
    registerAuthSessionBridge: (bridge: AuthSessionBridge | null) => {
      bridgeHolder.bridge = bridge;
    },
  };
});

vi.mock('../../services/authService', async () => {
  const actual = await vi.importActual<typeof import('../../services/authService')>(
    '../../services/authService'
  );
  return {
    ...actual,
    authService: mockAuthService,
  };
});

import { ApiClientError } from '../../api/client';
import { AuthProvider, useAuth } from '../AuthContext';

function makeTokenResponse(
  id: number,
  email: string,
  accessToken: string
): BackendTokenResponse {
  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: 900,
    user: {
      id,
      email,
      name: `User ${id}`,
      auth_provider: 'email',
      email_verified: true,
      profile_image: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  };
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <AuthProvider>{children}</AuthProvider>
);

describe('AuthContext session epoch and refresh deduplication', () => {
  beforeEach(() => {
    bridgeHolder.bridge = null;
    mockAuthService.isBackendConfigured.mockReturnValue(true);
    mockAuthService.refreshSession.mockReset();
    mockAuthService.logout.mockReset();
    mockAuthService.logout.mockResolvedValue({ message: 'Logged out' });
  });

  it('deduplicates concurrent refresh calls and keeps session identity epoch stable on token renewal', async () => {
    const initialRefresh = createDeferred<BackendTokenResponse>();
    const midSessionRefresh = createDeferred<BackendTokenResponse>();
    mockAuthService.refreshSession
      .mockReturnValueOnce(initialRefresh.promise)
      .mockReturnValueOnce(midSessionRefresh.promise);

    const { result } = renderHook(() => useAuth(), { wrapper });

    // Resolve initial mount refresh
    await act(async () => {
      initialRefresh.resolve(makeTokenResponse(7, 'u7@example.com', 'token-v1'));
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.accessToken).toBe('token-v1'));

    const epochBefore = bridgeHolder.bridge!.getSessionEpoch();

    // Trigger two concurrent refreshes via bridge + public refreshSession
    let pBridge!: Promise<string | null>;
    let pPublic!: Promise<boolean>;
    act(() => {
      pBridge = bridgeHolder.bridge!.refreshAccessToken();
      pPublic = result.current.refreshSession(true);
    });

    expect(mockAuthService.refreshSession).toHaveBeenCalledTimes(2); // 1 initial + 1 deduplicated

    await act(async () => {
      midSessionRefresh.resolve(makeTokenResponse(7, 'u7@example.com', 'token-v2'));
      await Promise.resolve();
    });

    expect(await pBridge).toBe('token-v2');
    expect(await pPublic).toBe(true);
    expect(result.current.accessToken).toBe('token-v2');
    expect(bridgeHolder.bridge!.getSessionEpoch()).toBe(epochBefore);
  });

  it('prevents logout during pending refresh from resurrecting an authenticated session', async () => {
    const deferredRefresh = createDeferred<BackendTokenResponse>();
    mockAuthService.refreshSession.mockReturnValueOnce(deferredRefresh.promise);

    const { result } = renderHook(() => useAuth(), { wrapper });
    const epochBeforeLogout = bridgeHolder.bridge!.getSessionEpoch();

    await act(async () => {
      await result.current.logout();
    });

    expect(bridgeHolder.bridge!.getSessionEpoch()).toBeGreaterThan(epochBeforeLogout);
    expect(result.current.user).toBeNull();
    expect(result.current.accessToken).toBeNull();

    // Late resolution of the pre-logout refresh must be discarded
    await act(async () => {
      deferredRefresh.resolve(makeTokenResponse(7, 'u7@example.com', 'resurrected-token'));
      await Promise.resolve();
    });

    expect(result.current.user).toBeNull();
    expect(result.current.accessToken).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
  });

  it('prevents stale refresh from overwriting a newly established session after account switch', async () => {
    const initialRefresh = createDeferred<BackendTokenResponse>();
    const staleRefresh = createDeferred<BackendTokenResponse>();
    mockAuthService.refreshSession
      .mockReturnValueOnce(initialRefresh.promise)
      .mockReturnValueOnce(staleRefresh.promise);

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      initialRefresh.resolve(makeTokenResponse(1, 'a@example.com', 'token-a1'));
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.user?.id).toBe(1));

    const epochA = bridgeHolder.bridge!.getSessionEpoch();
    let bridgePromise!: Promise<string | null>;
    act(() => {
      bridgePromise = bridgeHolder.bridge!.refreshAccessToken();
    });

    // Switch to User B while User A's refresh is still pending
    act(() => {
      result.current.setBackendSession(makeTokenResponse(2, 'b@example.com', 'token-b1'));
    });

    expect(bridgeHolder.bridge!.getSessionEpoch()).toBeGreaterThan(epochA);
    expect(result.current.user?.id).toBe(2);
    expect(result.current.accessToken).toBe('token-b1');

    await act(async () => {
      staleRefresh.resolve(makeTokenResponse(1, 'a@example.com', 'token-a2'));
      await Promise.resolve();
    });

    expect(await bridgePromise).toBeNull();
    expect(result.current.user?.id).toBe(2);
    expect(result.current.accessToken).toBe('token-b1');
  });

  it('blocks subsequent silent refreshes after 401 until a new session is established', async () => {
    mockAuthService.refreshSession.mockRejectedValueOnce(
      new ApiClientError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Missing refresh token.',
      })
    );

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.isAuthInitializing).toBe(false));

    // Subsequent silent refresh must be blocked
    let token: string | null = 'initial';
    await act(async () => {
      token = await bridgeHolder.bridge!.refreshAccessToken();
    });
    expect(token).toBeNull();
    expect(mockAuthService.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('allows User B to start a fresh refresh after User A logout/switch and prevents A finally from clearing B in-flight promise', async () => {
    const initialRefresh = createDeferred<BackendTokenResponse>();
    const refreshA = createDeferred<BackendTokenResponse>();
    const refreshB = createDeferred<BackendTokenResponse>();
    mockAuthService.refreshSession
      .mockReturnValueOnce(initialRefresh.promise)
      .mockReturnValueOnce(refreshA.promise)
      .mockReturnValueOnce(refreshB.promise);

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      initialRefresh.resolve(makeTokenResponse(1, 'a@example.com', 'token-a1'));
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.user?.id).toBe(1));

    // 1. User A starts a refresh
    let promiseA!: Promise<string | null>;
    act(() => {
      promiseA = bridgeHolder.bridge!.refreshAccessToken();
    });
    expect(mockAuthService.refreshSession).toHaveBeenCalledTimes(2);

    // 2. User A logs out, then 3. User B establishes a new session
    await act(async () => {
      await result.current.logout();
      result.current.setBackendSession(makeTokenResponse(2, 'b@example.com', 'token-b1'));
    });
    expect(result.current.user?.id).toBe(2);
    expect(result.current.accessToken).toBe('token-b1');

    // 4-5. User B starts a new refresh before A settles -> must start a fresh request
    let promiseB1!: Promise<string | null>;
    act(() => {
      promiseB1 = bridgeHolder.bridge!.refreshAccessToken();
    });
    expect(mockAuthService.refreshSession).toHaveBeenCalledTimes(3);

    // 6-7. Resolve User A's old request -> must not modify User B's session
    await act(async () => {
      refreshA.resolve(makeTokenResponse(1, 'a@example.com', 'token-a-stale'));
      await Promise.resolve();
    });
    expect(await promiseA).toBeNull();
    expect(result.current.user?.id).toBe(2);
    expect(result.current.accessToken).toBe('token-b1');

    // 8. Verify User A's finally did NOT clear User B's in-flight promise
    let promiseB2!: Promise<boolean>;
    act(() => {
      promiseB2 = result.current.refreshSession(true);
    });
    expect(mockAuthService.refreshSession).toHaveBeenCalledTimes(3);

    // 9-10. Resolve User B's refresh -> User B gets new token
    await act(async () => {
      refreshB.resolve(makeTokenResponse(2, 'b@example.com', 'token-b2'));
      await Promise.resolve();
    });
    expect(await promiseB1).toBe('token-b2');
    expect(await promiseB2).toBe(true);
    expect(result.current.user?.id).toBe(2);
    expect(result.current.accessToken).toBe('token-b2');
  });
});
