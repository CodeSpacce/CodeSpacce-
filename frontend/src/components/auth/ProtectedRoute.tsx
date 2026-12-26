import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { authService } from '../../services/authService';
import type { AuthRouteLocationState } from '../../types/auth';
import { Spinner } from '../ui';

interface ProtectedRouteProps {
  children: ReactNode;
  allowRouteDemoState?: boolean;
  allowWhenBackendUnconfigured?: boolean;
  onlyRequireWhenQueryParam?: string;
}

export default function ProtectedRoute({
  children,
  allowRouteDemoState = false,
  allowWhenBackendUnconfigured = false,
  onlyRequireWhenQueryParam,
}: ProtectedRouteProps) {
  const location = useLocation();
  const { isAuthenticated, isAuthInitializing } = useAuth();
  const routeState = location.state as AuthRouteLocationState | null;
  const backendConfigured = authService.isBackendConfigured();

  if (allowWhenBackendUnconfigured && !backendConfigured) {
    return <>{children}</>;
  }

  if (onlyRequireWhenQueryParam) {
    const params = new URLSearchParams(location.search);
    if (!params.get(onlyRequireWhenQueryParam)) {
      return <>{children}</>;
    }
  }

  const hasDemoDraft = Boolean(
    !backendConfigured &&
      allowRouteDemoState &&
      routeState?.registration?.email
  );

  if (isAuthInitializing) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-[var(--cs-oat)] text-[var(--cs-navy)] dark:bg-black">
        <Spinner size="lg" label="Verifying authentication session" />
      </div>
    );
  }

  if (!isAuthenticated && !hasDemoDraft) {
    return (
      <Navigate
        to="/login"
        replace
        state={{
          from: `${location.pathname}${location.search}`,
          error: 'Unauthorized access. Please sign in to continue.',
        } satisfies AuthRouteLocationState}
      />
    );
  }

  return <>{children}</>;
}
