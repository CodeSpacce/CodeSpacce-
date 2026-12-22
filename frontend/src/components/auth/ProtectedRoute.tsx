import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { authService } from '../../services/authService';
import type { AuthRouteLocationState } from '../../types/auth';
import { Spinner } from '../ui';

interface ProtectedRouteProps {
  children: ReactNode;
  allowRouteDemoState?: boolean;
}

export default function ProtectedRoute({
  children,
  allowRouteDemoState = false,
}: ProtectedRouteProps) {
  const location = useLocation();
  const { isAuthenticated, isAuthInitializing } = useAuth();
  const routeState = location.state as AuthRouteLocationState | null;
  const hasDemoDraft = Boolean(
    !authService.isBackendConfigured() &&
      allowRouteDemoState &&
      routeState?.registration?.email
  );

  if (isAuthInitializing) {
    return (
      <div className="flex min-h-[240px] items-center justify-center">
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
