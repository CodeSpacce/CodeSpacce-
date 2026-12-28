import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ApiClientError,
  isApiConfigured,
  registerAuthSessionBridge,
  setAccessTokenProvider,
} from '../api/client';
import { authService, mapBackendUser } from '../services/authService';
import { getLocalGithubHandle } from '../utils/profilePreferences';
import type {
  AuthUser,
  BackendTokenResponse,
  RegistrationFormData,
} from '../types/auth';
import { mapAuthErrorMessage } from '../utils/validation';

const REMEMBERED_EMAIL_KEY = 'codespacce-remembered-email';

export interface LogoutResult {
  ok: boolean;
  backendRevoked: boolean;
  error?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isAuthInitializing: boolean;
  authError: string | null;
  rememberedEmail: string;
  setRememberedEmail: (email: string | null) => void;
  setBackendSession: (tokenData: BackendTokenResponse) => void;
  refreshSession: (silent?: boolean) => Promise<boolean>;
  setDemoSessionUser: (registration?: Partial<Omit<RegistrationFormData, 'password'>>) => void;
  updateLocalUserProfile: (patch: {
    fullName: string;
    profileImage?: string | null;
    github?: string | null;
  }) => void;
  applyBackendUserProfile: (updated: BackendTokenResponse['user']) => void;
  logout: () => Promise<LogoutResult>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readRememberedEmail(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isAuthInitializing, setIsAuthInitializing] = useState<boolean>(() => isApiConfigured());
  const [authError, setAuthError] = useState<string | null>(null);
  const [rememberedEmail, setRememberedEmailState] = useState<string>(readRememberedEmail);

  const refreshInFlightRef = useRef<Promise<string | null> | null>(null);
  const refreshBlockedAfter401Ref = useRef(false);
  const hasAttemptedInitialRefreshRef = useRef(false);
  const sessionEpochRef = useRef(0);
  const accessTokenRef = useRef<string | null>(null);

  useEffect(() => {
    accessTokenRef.current = accessToken;
  }, [accessToken]);

  const setRememberedEmail = useCallback((email: string | null) => {
    const cleaned = email?.trim() ?? '';
    setRememberedEmailState(cleaned);
    if (typeof window === 'undefined') return;
    try {
      if (cleaned) {
        window.localStorage.setItem(REMEMBERED_EMAIL_KEY, cleaned);
      } else {
        window.localStorage.removeItem(REMEMBERED_EMAIL_KEY);
      }
    } catch {
      // Ignore restricted storage errors
    }
  }, []);

  const setBackendSession = useCallback((tokenData: BackendTokenResponse) => {
    sessionEpochRef.current += 1;
    refreshInFlightRef.current = null;
    refreshBlockedAfter401Ref.current = false;
    hasAttemptedInitialRefreshRef.current = true;
    accessTokenRef.current = tokenData.access_token;
    setAccessToken(tokenData.access_token);
    const mapped = mapBackendUser(tokenData.user);
    setUser({
      ...mapped,
      github: mapped.github ?? getLocalGithubHandle(mapped.email),
    });
    setAuthError(null);
    setIsAuthInitializing(false);
  }, []);

  const refreshSessionToken = useCallback((silent = false): Promise<string | null> => {
    if (!authService.isBackendConfigured()) {
      setIsAuthInitializing(false);
      return Promise.resolve(null);
    }

    // Deduplicate concurrent refresh attempts so React StrictMode double-mounts
    // or simultaneous callers never trigger parallel token rotations or repeated 401s.
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    // Never auto-retry silent refreshes after receiving a 401 until a new login succeeds.
    if (silent && refreshBlockedAfter401Ref.current) {
      setIsAuthInitializing(false);
      return Promise.resolve(null);
    }

    const epochAtStart = sessionEpochRef.current;

    let requestPromise!: Promise<string | null>;
    requestPromise = (async () => {
      try {
        const tokenData = await authService.refreshSession();
        if (sessionEpochRef.current !== epochAtStart) {
          return null;
        }
        refreshBlockedAfter401Ref.current = false;
        accessTokenRef.current = tokenData.access_token;
        setAccessToken(tokenData.access_token);
        const mapped = mapBackendUser(tokenData.user);
        setUser({
          ...mapped,
          github: mapped.github ?? getLocalGithubHandle(mapped.email),
        });
        setAuthError(null);
        return tokenData.access_token;
      } catch (error) {
        if (sessionEpochRef.current !== epochAtStart) {
          return null;
        }
        accessTokenRef.current = null;
        setAccessToken(null);
        setUser((prev) => (prev?.source === 'backend' ? null : prev));
        if (error instanceof ApiClientError && error.status === 401) {
          refreshBlockedAfter401Ref.current = true;
        }
        if (!silent) {
          setAuthError(mapAuthErrorMessage(error, 'session'));
        }
        return null;
      } finally {
        if (refreshInFlightRef.current === requestPromise) {
          refreshInFlightRef.current = null;
        }
        setIsAuthInitializing(false);
      }
    })();

    refreshInFlightRef.current = requestPromise;
    return requestPromise;
  }, []);

  const refreshSession = useCallback(
    async (silent = false): Promise<boolean> => Boolean(await refreshSessionToken(silent)),
    [refreshSessionToken]
  );

  useEffect(() => {
    setAccessTokenProvider(() => accessTokenRef.current);
    registerAuthSessionBridge({
      refreshAccessToken: () => refreshSessionToken(true),
      getSessionEpoch: () => sessionEpochRef.current,
    });
    return () => {
      setAccessTokenProvider(null);
      registerAuthSessionBridge(null);
    };
  }, [refreshSessionToken]);

  useEffect(() => {
    if (!authService.isBackendConfigured()) {
      setIsAuthInitializing(false);
      return;
    }
    // Wait cleanly when StrictMode remounts while the initial refresh is still in-flight
    // instead of clearing isAuthInitializing before the 200 OK session response arrives.
    if (refreshInFlightRef.current || hasAttemptedInitialRefreshRef.current) {
      if (!refreshInFlightRef.current) {
        setIsAuthInitializing(false);
      }
      return;
    }
    hasAttemptedInitialRefreshRef.current = true;
    void refreshSession(true);
  }, [refreshSession]);

  const setDemoSessionUser = useCallback(
    (registration?: Partial<Omit<RegistrationFormData, 'password'>>) => {
      const email = registration?.email?.trim();
      const fullName = registration?.fullName?.trim();
      if (!email && !fullName) return;

      setUser({
        fullName: fullName || email || 'Local User',
        email: email || '',
        github: registration?.github,
        profileImage: null,
        source: 'local-demo',
      });
      setAuthError(null);
    },
    []
  );

  const updateLocalUserProfile = useCallback(
    (patch: { fullName: string; profileImage?: string | null; github?: string | null }) => {
      setUser((prev) =>
        prev
          ? {
              ...prev,
              fullName: patch.fullName.trim(),
              profileImage: patch.profileImage ?? prev.profileImage ?? null,
              github: patch.github !== undefined ? patch.github ?? undefined : prev.github,
            }
          : prev
      );
    },
    []
  );

  const applyBackendUserProfile = useCallback((updated: BackendTokenResponse['user']) => {
    const mapped = mapBackendUser(updated);
    setUser((prev) => ({
      ...mapped,
      github: mapped.github ?? prev?.github ?? getLocalGithubHandle(mapped.email),
    }));
  }, []);

  const logout = useCallback(async (): Promise<LogoutResult> => {
    const hadBackendSession = Boolean(accessToken || user?.source === 'backend');

    // Clear frontend auth state safely without touching dashboard projects, workspace files, or theme
    sessionEpochRef.current += 1;
    refreshInFlightRef.current = null;
    refreshBlockedAfter401Ref.current = true;
    accessTokenRef.current = null;
    setAccessToken(null);
    setUser(null);
    setAuthError(null);

    if (!authService.isBackendConfigured()) {
      return {
        ok: true,
        backendRevoked: false,
      };
    }

    try {
      await authService.logout();
      return {
        ok: true,
        backendRevoked: hadBackendSession || true,
      };
    } catch (error) {
      const message = mapAuthErrorMessage(error, 'logout');
      return {
        ok: false,
        backendRevoked: false,
        error: message,
      };
    }
  }, [accessToken, user?.source]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      accessToken,
      isAuthenticated: Boolean(user),
      isAuthInitializing,
      authError,
      rememberedEmail,
      setRememberedEmail,
      setBackendSession,
      refreshSession,
      setDemoSessionUser,
      updateLocalUserProfile,
      applyBackendUserProfile,
      logout,
      clearAuthError,
    }),
    [
      user,
      accessToken,
      isAuthInitializing,
      authError,
      rememberedEmail,
      setRememberedEmail,
      setBackendSession,
      refreshSession,
      setDemoSessionUser,
      updateLocalUserProfile,
      applyBackendUserProfile,
      logout,
      clearAuthError,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
