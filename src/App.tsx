import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Link, Route, Routes, useLocation } from 'react-router-dom';
import AuthShell from './components/AuthShell';
import Dashboard from './pages/Dashboard';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import VerifyOTP from './pages/VerifyOTP';

function getRouteShellConfig(pathname: string) {
  switch (pathname) {
    case '/login':
      return {
        maxWidthClass: 'max-w-[400px]',
        showThemeToggle: false,
        headerAction: (
          <>
            <span className="hidden sm:inline">New to CodeSpacce?</span>
            <Link to="/register" className="cs-pill-link">
              <span>Create account</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </>
        ),
      };
    case '/register':
      return {
        maxWidthClass: 'max-w-[430px]',
        showThemeToggle: false,
        headerAction: (
          <>
            <span className="hidden sm:inline">Already have an account?</span>
            <Link to="/login" className="cs-pill-link">
              <span>Sign in</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </>
        ),
      };
    case '/verify-otp':
      return {
        maxWidthClass: 'max-w-[460px]',
        showThemeToggle: false,
        headerAction: (
          <Link to="/login" className="cs-pill-link">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to login</span>
          </Link>
        ),
      };
    case '/dashboard':
      return {
        maxWidthClass: 'max-w-[520px]',
        showThemeToggle: true,
        headerAction: (
          <Link to="/" className="cs-pill-link">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Home</span>
          </Link>
        ),
      };
    default:
      return {
        maxWidthClass: 'max-w-[400px]',
        showThemeToggle: true,
        headerAction: undefined,
      };
  }
}

export default function App() {
  const { pathname } = useLocation();
  const { maxWidthClass, headerAction, showThemeToggle } = getRouteShellConfig(pathname);

  return (
    <AuthShell
      maxWidthClass={maxWidthClass}
      headerAction={headerAction}
      showThemeToggle={showThemeToggle}
    >
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/verify-otp" element={<VerifyOTP />} />
        <Route path="/dashboard" element={<Dashboard />} />
      </Routes>
    </AuthShell>
  );
}
