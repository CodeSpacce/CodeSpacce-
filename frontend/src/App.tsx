import { ArrowLeft, ArrowRight } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import { Spinner } from './components/ui';
import ProtectedRoute from './components/auth/ProtectedRoute';
import AuthLayout from './layouts/AuthLayout';
import Dashboard from './pages/Dashboard';
import Activity from './pages/Activity';
import Achievements from './pages/Achievements';
import ForgotPassword from './pages/ForgotPassword';
import Landing from './pages/Landing';
import Login from './pages/Login';
import NotFound from './pages/NotFound';
import ProfileSetup from './pages/ProfileSetup';
import Register from './pages/Register';
import ResetPassword from './pages/ResetPassword';
import VerifyOTP from './pages/VerifyOTP';

const Workspace = lazy(() => import('./pages/Workspace'));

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

export default function App() {
  const { pathname } = useLocation();
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';

  if (normalizedPath === '/workspace') {
    return (
      <Suspense
        fallback={
          <div className="flex h-dvh w-full items-center justify-center bg-[var(--cs-oat)] text-[var(--cs-navy)] dark:bg-black">
            <Spinner size="lg" label="Loading CodeSpacce Workspace" />
          </div>
        }
      >
        <Routes>
          <Route
            path="/workspace"
            element={
              <ProtectedRoute allowWhenBackendUnconfigured onlyRequireWhenQueryParam="project">
                <Workspace />
              </ProtectedRoute>
            }
          />
        </Routes>
      </Suspense>
    );
  }

  if (normalizedPath === '/dashboard') {
    return (
      <Routes>
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute allowWhenBackendUnconfigured>
              <Dashboard />
            </ProtectedRoute>
          }
        />
      </Routes>
    );
  }

  if (normalizedPath === '/activity') {
    return (
      <Routes>
        <Route
          path="/activity"
          element={
            <ProtectedRoute allowWhenBackendUnconfigured>
              <Activity />
            </ProtectedRoute>
          }
        />
      </Routes>
    );
  }

  if (normalizedPath === '/achievements') {
    return (
      <Routes>
        <Route
          path="/achievements"
          element={
            <ProtectedRoute allowWhenBackendUnconfigured>
              <Achievements />
            </ProtectedRoute>
          }
        />
      </Routes>
    );
  }

  const { maxWidthClass, headerAction, showThemeToggle } = getRouteShellConfig(pathname);

  return (
    <AuthLayout
      maxWidthClass={maxWidthClass}
      headerAction={headerAction}
      showThemeToggle={showThemeToggle}
    >
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/verify-otp" element={<VerifyOTP />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route
          path="/profile-setup"
          element={
            <ProtectedRoute allowRouteDemoState>
              <ProfileSetup />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AuthLayout>
  );
}
