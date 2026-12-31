import { lazy, type ReactElement, StrictMode, Suspense, useMemo, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import RouteErrorBoundary from '../components/common/RouteErrorBoundary';

const mockUseAuth = vi.fn();
const mockIsApiConfigured = vi.fn(() => false);
const mockDashboardState = vi.hoisted(() => ({
  shouldFail: false,
  calls: 0,
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    isApiConfigured: () => mockIsApiConfigured(),
  };
});

vi.mock('../pages/Landing', () => ({
  default: () => <div data-testid="page-landing">Landing Page</div>,
}));
vi.mock('../pages/Login', () => ({
  default: () => <div data-testid="page-login">Login Page</div>,
}));
vi.mock('../pages/Dashboard', () => {
  mockDashboardState.calls += 1;
  if (mockDashboardState.shouldFail) {
    throw new Error('ChunkLoadError: secret-internal-stack-trace-xyz');
  }
  return {
    default: () => <div data-testid="page-dashboard">Dashboard Page</div>,
  };
});
vi.mock('../pages/NotFound', () => ({
  default: () => <div data-testid="page-not-found">Not Found Page</div>,
}));
vi.mock('../pages/Register', async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  return {
    default: () => <div data-testid="page-register">Register Page</div>,
  };
});

describe('App route-level code splitting & RouteErrorBoundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDashboardState.shouldFail = false;
    mockDashboardState.calls = 0;
    mockIsApiConfigured.mockReturnValue(false);
    mockUseAuth.mockReturnValue({
      user: null,
      accessToken: null,
      isAuthInitializing: false,
      logout: vi.fn(),
    });
  });

  it('renders lazy auth and public routes with direct navigation', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('page-landing')).toBeInTheDocument();
  });

  it('renders lazy Dashboard route when unconfigured/local mode allows access', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('page-dashboard')).toBeInTheDocument();
  });

  it('preserves ProtectedRoute redirect to /login for unauthenticated backend users', async () => {
    mockIsApiConfigured.mockReturnValue(true);
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <App />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('page-login')).toBeInTheDocument();
    });
  });

  it('renders lazy NotFound route for unknown paths', async () => {
    render(
      <MemoryRouter initialEntries={['/does-not-exist']}>
        <App />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('page-not-found')).toBeInTheDocument();
  });

  it('renders Suspense fallback while pending, catches lazy chunk failure without leaking internals, and retries with a fresh import', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReload = vi.fn();
    let attempt = 0;
    let resolveSecondAttempt!: (mod: { default: () => ReactElement }) => void;

    const loader = vi.fn(() => {
      attempt += 1;
      if (attempt === 1) {
        return Promise.reject(new Error('Failed to fetch dynamically imported module /assets/secret-hash.js'));
      }
      return new Promise<{ default: () => ReactElement }>((resolve) => {
        resolveSecondAttempt = resolve;
      });
    });

    function Harness() {
      const [retryKey, setRetryKey] = useState(0);
      const LazyTarget = useMemo(() => lazy(loader), [retryKey]);
      return (
        <RouteErrorBoundary
          resetKey="/dashboard"
          onRetry={() => setRetryKey((n) => n + 1)}
          onReload={onReload}
        >
          <Suspense fallback={<div role="status">Loading route...</div>}>
            <LazyTarget />
          </Suspense>
        </RouteErrorBoundary>
      );
    }

    try {
      render(<Harness />);

      // Initial pending Suspense fallback
      expect(screen.getByRole('status')).toHaveTextContent('Loading route...');

      // First import rejects -> ErrorBoundary recovery UI appears without internal error text
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Unable to load this page');
      expect(alert).not.toHaveTextContent('secret-hash.js');
      expect(alert).not.toHaveTextContent('Failed to fetch dynamically imported module');
      expect(loader).toHaveBeenCalledTimes(1);

      // Reload button triggers reload callback
      fireEvent.click(screen.getByRole('button', { name: 'Reload application' }));
      expect(onReload).toHaveBeenCalledTimes(1);

      // Retry button creates a fresh lazy import (2nd loader invocation) and shows Suspense fallback again
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(loader).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('status')).toHaveTextContent('Loading route...');

      // Resolve 2nd import -> recovered page renders
      resolveSecondAttempt({
        default: () => <div data-testid="recovered-route">Recovered Route</div>,
      });
      expect(await screen.findByTestId('recovered-route')).toBeInTheDocument();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('resolves asynchronously loaded App routes cleanly under StrictMode without infinite Suspense loops', async () => {
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/register']}>
          <App />
        </MemoryRouter>
      </StrictMode>
    );

    expect(screen.getByRole('status', { name: 'Loading page' })).toBeInTheDocument();
    expect(await screen.findByTestId('page-register')).toBeInTheDocument();
  });
});
