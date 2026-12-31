import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WorkspaceSecondaryLayout from '../WorkspaceSecondaryLayout';
import { dashboardService } from '../../../services/dashboardService';

const mockAuthState = vi.hoisted(() => ({
  user: {
    id: 9,
    fullName: 'Bob Dev',
    email: 'bob@example.com',
    source: 'backend',
  } as { id: number; fullName: string; email: string; source: string } | null,
  accessToken: 'tok-user-9' as string | null,
  isAuthInitializing: true,
  logout: vi.fn(),
}));

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

describe('WorkspaceSecondaryLayout auth & scoping (BUG-0024)', () => {
  beforeEach(() => {
    mockAuthState.user = {
      id: 9,
      fullName: 'Bob Dev',
      email: 'bob@example.com',
      source: 'backend',
    };
    mockAuthState.accessToken = 'tok-user-9';
    mockAuthState.isAuthInitializing = true;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('waits for isAuthInitializing and passes accessToken and userId to loadDashboardSnapshot', async () => {
    const loadSpy = vi
      .spyOn(dashboardService, 'loadDashboardSnapshot')
      .mockResolvedValue({
        projects: [],
        activities: [],
        notifications: [],
        source: 'backend',
      });

    const layoutProps = {
      section: 'activity' as const,
      title: 'Activity',
      subtitle: 'Recent events',
      icon: <span>icon</span>,
      backendStatus: 'backend-ready' as const,
      statusNote: null,
      isRefreshing: false,
      onRefresh: vi.fn(),
    };

    const { rerender } = render(
      <MemoryRouter>
        <WorkspaceSecondaryLayout {...layoutProps}>
          <div>child</div>
        </WorkspaceSecondaryLayout>
      </MemoryRouter>
    );

    expect(loadSpy).not.toHaveBeenCalled();

    mockAuthState.isAuthInitializing = false;
    rerender(
      <MemoryRouter>
        <WorkspaceSecondaryLayout {...layoutProps}>
          <div>child</div>
        </WorkspaceSecondaryLayout>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(loadSpy).toHaveBeenCalledWith('tok-user-9', 9, expect.any(AbortSignal));
    });
  });

  it('catches rejected loadDashboardSnapshot without throwing unhandled rejection', async () => {
    mockAuthState.isAuthInitializing = false;
    vi.spyOn(dashboardService, 'loadDashboardSnapshot').mockRejectedValue(new Error('401 Unauthorized'));

    render(
      <MemoryRouter>
        <WorkspaceSecondaryLayout
          section="activity"
          title="Activity"
          subtitle="Recent events"
          icon={<span>icon</span>}
          backendStatus="backend-unavailable"
          statusNote={null}
          isRefreshing={false}
          onRefresh={vi.fn()}
        >
          <div>child</div>
        </WorkspaceSecondaryLayout>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(dashboardService.loadDashboardSnapshot).toHaveBeenCalled();
    });
  });
});
