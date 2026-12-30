import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '../ui';

interface RouteErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  onRetry?: () => void;
  onReload?: () => void;
  compact?: boolean;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  lastResetKey?: string;
}

export default class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  state: RouteErrorBoundaryState = {
    hasError: false,
    lastResetKey: this.props.resetKey,
  };

  static getDerivedStateFromError(): Partial<RouteErrorBoundaryState> {
    return { hasError: true };
  }

  static getDerivedStateFromProps(
    props: RouteErrorBoundaryProps,
    state: RouteErrorBoundaryState
  ): Partial<RouteErrorBoundaryState> | null {
    if (props.resetKey !== state.lastResetKey) {
      return {
        hasError: false,
        lastResetKey: props.resetKey,
      };
    }
    return null;
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Intentionally omit raw error/stack exposure in production UI.
  }

  private handleRetry = (): void => {
    this.props.onRetry?.();
    this.setState({ hasError: false });
  };

  private handleReload = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const wrapperClass = this.props.compact
      ? 'flex min-h-[240px] w-full flex-col items-center justify-center px-4 py-8 text-center'
      : 'flex h-dvh w-full flex-col items-center justify-center bg-[var(--cs-oat)] px-6 text-center text-[var(--cs-navy)] dark:bg-black dark:text-[#F7F4F0]';

    return (
      <div role="alert" className={wrapperClass}>
        <div className="max-w-md space-y-4">
          <h2 className="text-lg font-semibold">Unable to load this page</h2>
          <p className="text-sm opacity-80">
            A network interruption or an updated deployment prevented this view from loading.
            You can retry loading the page or reload the application.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Button type="button" variant="primary" onClick={this.handleRetry}>
              Retry
            </Button>
            <Button type="button" variant="secondary" onClick={this.handleReload}>
              Reload application
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
