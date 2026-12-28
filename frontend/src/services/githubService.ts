import { apiRequest, isApiConfigured } from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';

export interface GitHubConnectionStatus {
  connected: boolean;
  github_user_id?: number | null;
  github_login?: string | null;
  scopes: string[];
  connected_at?: string | null;
  updated_at?: string | null;
}

export interface GitHubRepoSummary {
  id: number;
  name: string;
  full_name: string;
  owner: string;
  private: boolean;
  default_branch: string;
  html_url: string;
  description?: string | null;
}

export interface GitHubRepoListResponse {
  items: GitHubRepoSummary[];
  page: number;
  per_page: number;
  has_next: boolean;
}

export interface GitHubBranchSummary {
  name: string;
  commit_sha: string;
  protected: boolean;
}

export interface GitHubCommitSummary {
  sha: string;
  short_sha: string;
  message: string;
  author_name?: string | null;
  author_date?: string | null;
  html_url: string;
}

export interface GitHubCommitListResponse {
  items: GitHubCommitSummary[];
  page: number;
  per_page: number;
  has_next: boolean;
}

export interface GitHubImportResult {
  project_id: number;
  repository_full_name: string;
  selected_branch: string;
  commit_sha: string;
  imported_files: number;
  skipped_files: string[];
}

export interface GitHubSyncStatus {
  repository_full_name: string;
  branch: string;
  last_synced_sha?: string | null;
  remote_head_sha: string;
  remote_changed: boolean;
  local_changed_paths: string[];
  in_sync: boolean;
}

export interface GitHubPushResult {
  repository_full_name: string;
  branch: string;
  previous_sha?: string | null;
  commit_sha: string;
  files_committed: number;
}

export interface GitHubPullResult {
  repository_full_name: string;
  branch: string;
  previous_sha?: string | null;
  commit_sha: string;
  added_files: number;
  updated_files: number;
  deleted_files: number;
  skipped_files: string[];
}

export const githubService = {
  isSupported(): boolean {
    return isApiConfigured();
  },

  async getConnectionStatus(): Promise<GitHubConnectionStatus> {
    return apiRequest<GitHubConnectionStatus>(API_ENDPOINTS.github.connection, {
      method: 'GET',
    });
  },

  async getConnectUrl(redirectTo?: string): Promise<string> {
    const query = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
    const data = await apiRequest<{ authorization_url: string }>(
      `${API_ENDPOINTS.github.connect}${query}`,
      {
        method: 'GET',
        credentials: 'include',
      }
    );
    return data.authorization_url;
  },

  async disconnect(): Promise<{ disconnected: boolean }> {
    return apiRequest<{ disconnected: boolean }>(API_ENDPOINTS.github.connection, {
      method: 'DELETE',
    });
  },

  async listRepositories(params?: {
    page?: number;
    perPage?: number;
    query?: string;
  }): Promise<GitHubRepoListResponse> {
    const search = new URLSearchParams();
    if (params?.page) search.set('page', String(params.page));
    if (params?.perPage) search.set('per_page', String(params.perPage));
    if (params?.query?.trim()) search.set('q', params.query.trim());
    const qs = search.toString();
    return apiRequest<GitHubRepoListResponse>(
      `${API_ENDPOINTS.github.repositories}${qs ? `?${qs}` : ''}`,
      { method: 'GET' }
    );
  },

  async listBranches(owner: string, repo: string): Promise<GitHubBranchSummary[]> {
    return apiRequest<GitHubBranchSummary[]>(API_ENDPOINTS.github.branches(owner, repo), {
      method: 'GET',
    });
  },

  async createBranch(
    owner: string,
    repo: string,
    payload: { branch: string; source_branch?: string }
  ): Promise<GitHubBranchSummary> {
    return apiRequest<GitHubBranchSummary>(API_ENDPOINTS.github.branches(owner, repo), {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async deleteBranch(owner: string, repo: string, branch: string): Promise<void> {
    await apiRequest(API_ENDPOINTS.github.deleteBranch(owner, repo, branch), {
      method: 'DELETE',
    });
  },

  async listCommits(
    owner: string,
    repo: string,
    params?: { branch?: string; page?: number }
  ): Promise<GitHubCommitListResponse> {
    const search = new URLSearchParams();
    if (params?.branch) search.set('sha', params.branch);
    if (params?.page) search.set('page', String(params.page));
    const qs = search.toString();
    return apiRequest<GitHubCommitListResponse>(
      `${API_ENDPOINTS.github.commits(owner, repo)}${qs ? `?${qs}` : ''}`,
      { method: 'GET' }
    );
  },

  async importRepository(payload: {
    owner: string;
    repo: string;
    branch?: string;
    project_name?: string;
    description?: string;
  }): Promise<GitHubImportResult> {
    return apiRequest<GitHubImportResult>(API_ENDPOINTS.github.importProject, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getProjectSyncStatus(projectId: string | number): Promise<GitHubSyncStatus> {
    return apiRequest<GitHubSyncStatus>(API_ENDPOINTS.github.projectStatus(projectId), {
      method: 'GET',
    });
  },

  async pushProject(
    projectId: string | number,
    payload: { commit_message: string; branch?: string }
  ): Promise<GitHubPushResult> {
    return apiRequest<GitHubPushResult>(API_ENDPOINTS.github.projectPush(projectId), {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async pullProject(projectId: string | number): Promise<GitHubPullResult> {
    return apiRequest<GitHubPullResult>(API_ENDPOINTS.github.projectPull(projectId), {
      method: 'POST',
    });
  },
};
