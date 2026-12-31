import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitHubModal } from '../GitHubModal';
import { githubService } from '../../../services/githubService';

describe('GitHubModal search request discipline (BUG-0025)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not re-fetch connection/sync on every filter keystroke and searches repositories cleanly', async () => {
    const user = userEvent.setup();
    vi.spyOn(githubService, 'isSupported').mockReturnValue(true);
    const connSpy = vi
      .spyOn(githubService, 'getConnectionStatus')
      .mockResolvedValue({
        connected: true,
        github_login: 'octo-dev',
        scopes: ['repo'],
      });
    const listSpy = vi
      .spyOn(githubService, 'listRepositories')
      .mockResolvedValue({
        items: [
          {
            id: 1,
            name: 'codespacce',
            full_name: 'octo-dev/codespacce',
            owner: 'octo-dev',
            private: false,
            default_branch: 'main',
            html_url: 'https://github.com/octo-dev/codespacce',
          },
        ],
        page: 1,
        per_page: 25,
        has_next: false,
      });
    const syncSpy = vi.spyOn(githubService, 'getProjectSyncStatus').mockResolvedValue({
      linked: false,
      repository_full_name: null,
      branch: 'main',
      last_synced_sha: null,
      remote_head_sha: null,
      remote_changed: false,
      local_changed_paths: [],
      in_sync: true,
    } as never);

    render(
      <GitHubModal
        open
        projectId={10}
        projectName="Demo"
        isCloudProject
        onClose={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(connSpy).toHaveBeenCalledTimes(1);
      expect(listSpy).toHaveBeenCalledTimes(1);
      expect(syncSpy).toHaveBeenCalledTimes(1);
    });

    const filterInput = screen.getByPlaceholderText('Filter repositories...');
    await user.type(filterInput, 'codes');

    // Connection and sync must NOT fire again while typing in repository filter
    expect(connSpy).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith({
        page: 1,
        perPage: 25,
        query: 'codes',
      });
    });
    expect(connSpy).toHaveBeenCalledTimes(1);
  });
});
