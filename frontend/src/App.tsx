import { ArrowLeft, ArrowRight } from 'lucide-react';
import { type ComponentType, lazy, Suspense, useCallback, useState } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { Spinner } from './components/ui';
import ProtectedRoute from './components/auth/ProtectedRoute';
import RouteErrorBoundary from './components/common/RouteErrorBoundary';
import AuthLayout from './layouts/AuthLayout';

function createRetryableLazy<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>
): ComponentType<P & { retryKey?: number }> {
  const lazyByRetryKey = new Map<number, ComponentType<P>>();

  return function RetryableLazyRoute({ retryKey = 0, ...props }: P & { retryKey?: number }) {
    let LazyComponent = lazyByRetryKey.get(retryKey);
    if (!LazyComponent) {
      lazyByRetryKey.clear();
      LazyComponent = lazy(loader);
      lazyByRetryKey.set(retryKey, LazyComponent);
    }
    return <LazyComponent {...(props as P)} />;
  };
}

const Workspace = createRetryableLazy(() => import('./pages/Workspace'));
const Dashboard = createRetryableLazy(() => import('./pages/Dashboard'));
const Activity = createRetryableLazy(() => import('./pages/Activity'));
const Achievements = createRetryableLazy(() => import('./pages/Achievements'));
const ForgotPassword = createRetryableLazy(() => import('./pages/ForgotPassword'));
const Landing = createRetryableLazy(() => import('./pages/Landing'));
const Login = createRetryableLazy(() => import('./pages/Login'));
const NotFound = createRetryableLazy(() => import('./pages/NotFound'));
const ProfileSetup = createRetryableLazy(() => import('./pages/ProfileSetup'));
const Register = createRetryableLazy(() => import('./pages/Register'));
const ResetPassword = createRetryableLazy(() => import('./pages/ResetPassword'));
const VerifyOTP = createRetryableLazy(() => import('./pages/VerifyOTP'));

function getRouteShellConfig(pathname: string) {
  switch (pathname) {
    case '/':
      return {
        maxWidthClass: 'max-w-[400px] md:max-w-[450px]',
        showThemeToggle: true,
        headerAction: undefined,
      };
    case '/login':
      return {
        maxWidthClass: 'max-w-[400px] md:max-w-[450px]',
        showThemeToggle: true,
        headerAction: (
          <>
            <span className="hidden md:inline">New to CodeSpacce?</span>
            <Link to="/register" className="cs-pill-link">
              <span className="sm:hidden">Register</span>
              <span className="hidden sm:inline">Create account</span>
              <ArrowRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            </Link>
          </>
        ),
      };
    case '/register':
      return {
        maxWidthClass: 'max-w-[430px] md:max-w-[480px]',
        showThemeToggle: true,
        headerAction: (
          <>
            <span className="hidden md:inline">Already have an account?</span>
            <Link to="/login" className="cs-pill-link">
              <span>Sign in</span>
              <ArrowRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            </Link>
          </>
        ),
      };
    case '/verify-otp':
      return {
        maxWidthClass: 'max-w-[450px] md:max-w-[500px]',
        showThemeToggle: true,
        headerAction: (
          <Link to="/login" className="cs-pill-link">
            <ArrowLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            <span className="sm:hidden">Login</span>
            <span className="hidden sm:inline">Back to login</span>
          </Link>
        ),
      };
    case '/forgot-password':
      return {
        maxWidthClass: 'max-w-[430px] md:max-w-[470px]',
        showThemeToggle: true,
        headerAction: (
          <Link to="/login" className="cs-pill-link">
            <ArrowLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            <span className="sm:hidden">Login</span>
            <span className="hidden sm:inline">Back to login</span>
          </Link>
        ),
      };
    case '/reset-password':
      return {
        maxWidthClass: 'max-w-[430px] md:max-w-[470px]',
        showThemeToggle: true,
        headerAction: (
          <Link to="/login" className="cs-pill-link">
            <ArrowLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            <span className="sm:hidden">Login</span>
            <span className="hidden sm:inline">Back to login</span>
          </Link>
        ),
      };
    case '/profile-setup':
      return {
        maxWidthClass: 'max-w-[450px] md:max-w-[500px]',
        showThemeToggle: true,
        headerAction: (
          <Link to="/dashboard" className="cs-pill-link">
            <span>Dashboard</span>
            <ArrowRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
          </Link>
        ),
      };
    default:
      return {
        maxWidthClass: 'max-w-[440px] md:max-w-[480px]',
        showThemeToggle: true,
        headerAction: (
          <Link to="/" className="cs-pill-link">
            <ArrowLeft className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            <span>Home</span>
          </Link>
        ),
      };
  }
}

function FullPageRouteFallback({ label }: { label: string }) {
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-[var(--cs-oat)] text-[var(--cs-navy)] dark:bg-black">
      <Spinner size="lg" label={label} />
    </div>
  );
}

export default function App() {
  const { pathname } = useLocation();
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  const [routeRetryKey, setRouteRetryKey] = useState(0);
  const handleRouteRetry = useCallback(() => {
    setRouteRetryKey((prev) => prev + 1);
  }, []);

  if (normalizedPath === '/workspace') {
    return (
      <RouteErrorBoundary resetKey={normalizedPath} onRetry={handleRouteRetry}>
        <Suspense fallback={<FullPageRouteFallback label="Loading CodeSpacce Workspace" />}>
          <Routes>
            <Route
              path="/workspace"
              element={
                <ProtectedRoute allowWhenBackendUnconfigured onlyRequireWhenQueryParam="project">
                  <Workspace retryKey={routeRetryKey} />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    );
  }

  if (normalizedPath === '/dashboard') {
    return (
      <RouteErrorBoundary resetKey={normalizedPath} onRetry={handleRouteRetry}>
        <Suspense fallback={<FullPageRouteFallback label="Loading Dashboard" />}>
          <Routes>
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute allowWhenBackendUnconfigured>
                  <Dashboard retryKey={routeRetryKey} />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    );
  }

  if (normalizedPath === '/activity') {
    return (
      <RouteErrorBoundary resetKey={normalizedPath} onRetry={handleRouteRetry}>
        <Suspense fallback={<FullPageRouteFallback label="Loading Activity" />}>
          <Routes>
            <Route
              path="/activity"
              element={
                <ProtectedRoute allowWhenBackendUnconfigured>
                  <Activity retryKey={routeRetryKey} />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    );
  }

  if (normalizedPath === '/achievements') {
    return (
      <RouteErrorBoundary resetKey={normalizedPath} onRetry={handleRouteRetry}>
        <Suspense fallback={<FullPageRouteFallback label="Loading Achievements" />}>
          <Routes>
            <Route
              path="/achievements"
              element={
                <ProtectedRoute allowWhenBackendUnconfigured>
                  <Achievements retryKey={routeRetryKey} />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    );
  }

  const { maxWidthClass, headerAction, showThemeToggle } = getRouteShellConfig(pathname);

  return (
    <AuthLayout
      maxWidthClass={maxWidthClass}
      headerAction={headerAction}
      showThemeToggle={showThemeToggle}
    >
      <RouteErrorBoundary compact resetKey={normalizedPath} onRetry={handleRouteRetry}>
        <Suspense
          fallback={
            <div className="flex min-h-[240px] items-center justify-center">
              <Spinner size="md" label="Loading page" />
            </div>
          }
        >
          <Routes>
            <Route path="/" element={<Landing retryKey={routeRetryKey} />} />
            <Route path="/login" element={<Login retryKey={routeRetryKey} />} />
            <Route path="/register" element={<Register retryKey={routeRetryKey} />} />
            <Route path="/verify-otp" element={<VerifyOTP retryKey={routeRetryKey} />} />
            <Route path="/forgot-password" element={<ForgotPassword retryKey={routeRetryKey} />} />
            <Route path="/reset-password" element={<ResetPassword retryKey={routeRetryKey} />} />
            <Route
              path="/profile-setup"
              element={
                <ProtectedRoute allowRouteDemoState>
                  <ProfileSetup retryKey={routeRetryKey} />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<NotFound retryKey={routeRetryKey} />} />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    </AuthLayout>
  );
}
