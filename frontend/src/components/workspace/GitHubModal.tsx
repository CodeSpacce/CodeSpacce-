import {
  CheckCircle2,
  Download,
  ExternalLink,
  GitBranch,
  GitCommit,
  Link2,
  RefreshCw,
  Unlink,
  Upload,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  githubService,
  type GitHubBranchSummary,
  type GitHubCommitSummary,
  type GitHubConnectionStatus,
  type GitHubRepoSummary,
  type GitHubSyncStatus,
} from '../../services/githubService';
import { Button, Modal, Spinner } from '../ui';

interface GitHubModalProps {
  open: boolean;
  projectId?: string | number | null;
  projectName?: string;
  isCloudProject?: boolean;
  canSync?: boolean;
  onImportedProject?: (projectId: number, repoFullName: string) => void;
  onProjectSynced?: () => Promise<void> | void;
  onClose: () => void;
}

export function GitHubModal({
  open,
  projectId = null,
  projectName,
  isCloudProject = false,
  canSync = true,
  onImportedProject,
  onProjectSynced,
  onClose,
}: GitHubModalProps) {
  const [connection, setConnection] = useState<GitHubConnectionStatus | null>(null);
  const [syncStatus, setSyncStatus] = useState<GitHubSyncStatus | null>(null);
  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [repoSearch, setRepoSearch] = useState('');
  const [selectedRepo, setSelectedRepo] = useState<GitHubRepoSummary | null>(null);
  const [branches, setBranches] = useState<GitHubBranchSummary[]>([]);
  const [selectedBranch, setSelectedBranch] = useState('');
  const [commits, setCommits] = useState<GitHubCommitSummary[]>([]);
  const [newBranchName, setNewBranchName] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [pushBranch, setPushBranch] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const repoSearchRef = useRef(repoSearch);
  repoSearchRef.current = repoSearch;
  const searchSeqRef = useRef(0);
  const searchTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (searchTimerRef.current !== null) {
        window.clearTimeout(searchTimerRef.current);
        searchTimerRef.current = null;
      }
    };
  }, []);

  const isNumericCloudProject =
    isCloudProject &&
    projectId !== null &&
    projectId !== undefined &&
    /^\d+$/.test(String(projectId));

  const searchRepositories = useCallback(async (query: string) => {
    if (!githubService.isSupported()) return;
    const seq = ++searchSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const repoData = await githubService.listRepositories({
        page: 1,
        perPage: 25,
        query,
      });
      if (!mountedRef.current || searchSeqRef.current !== seq) return;
      setRepos(repoData.items);
    } catch (err) {
      if (!mountedRef.current || searchSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : 'Unable to search repositories.');
    } finally {
      if (mountedRef.current && searchSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, []);

  const loadGitHubState = useCallback(async () => {
    if (!githubService.isSupported()) {
      setError('Backend API URL is not configured (set VITE_API_BASE_URL).');
      return;
    }

    const seq = ++searchSeqRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const status = await githubService.getConnectionStatus();
      if (!mountedRef.current || searchSeqRef.current !== seq) return;
      setConnection(status);

      if (status.connected) {
        const repoData = await githubService.listRepositories({
          page: 1,
          perPage: 25,
          query: repoSearchRef.current,
        });
        if (!mountedRef.current || searchSeqRef.current !== seq) return;
        setRepos(repoData.items);

        if (isNumericCloudProject) {
          try {
            const sync = await githubService.getProjectSyncStatus(String(projectId));
            if (!mountedRef.current) return;
            setSyncStatus(sync);
            setPushBranch(sync.branch);
          } catch {
            if (!mountedRef.current) return;
            setSyncStatus(null);
          }
        } else {
          setSyncStatus(null);
        }
      } else {
        setRepos([]);
        setSyncStatus(null);
      }
    } catch (err) {
      if (!mountedRef.current || searchSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : 'Unable to load GitHub status.');
    } finally {
      if (mountedRef.current && searchSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, [isNumericCloudProject, projectId]);

  useEffect(() => {
    if (open) {
      setNotice(null);
      void loadGitHubState();
    } else if (searchTimerRef.current !== null) {
      window.clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
  }, [open, loadGitHubState]);

  const loadRepoDetails = async (repo: GitHubRepoSummary) => {
    setSelectedRepo(repo);
    setSelectedBranch(repo.default_branch);
    setError(null);
    setIsBusy(true);
    try {
      const [branchList, commitList] = await Promise.all([
        githubService.listBranches(repo.owner, repo.name),
        githubService.listCommits(repo.owner, repo.name, { branch: repo.default_branch }),
      ]);
      setBranches(branchList);
      setCommits(commitList.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect repository.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleConnect = async () => {
    setIsBusy(true);
    setError(null);
    try {
      const redirectTo =
        typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/dashboard';
      const url = await githubService.getConnectUrl(redirectTo);
      if (typeof window !== 'undefined') {
        window.location.assign(url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initiate GitHub OAuth.');
      setIsBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setIsBusy(true);
    setError(null);
    try {
      await githubService.disconnect();
      setConnection({ connected: false, scopes: [] });
      setRepos([]);
      setSelectedRepo(null);
      setSyncStatus(null);
      setNotice('GitHub account disconnected.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect GitHub account.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleImportRepo = async () => {
    if (!selectedRepo) return;
    setIsBusy(true);
    setError(null);
    setNotice(null);
    try {
      const imported = await githubService.importRepository({
        owner: selectedRepo.owner,
        repo: selectedRepo.name,
        branch: selectedBranch || selectedRepo.default_branch,
      });
      setNotice(
        `Imported ${imported.repository_full_name} (${imported.imported_files} files on ${imported.selected_branch}).`
      );
      onImportedProject?.(imported.project_id, imported.repository_full_name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Repository import failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleCreateBranch = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedRepo || !newBranchName.trim()) return;
    setIsBusy(true);
    setError(null);
    try {
      await githubService.createBranch(selectedRepo.owner, selectedRepo.name, {
        branch: newBranchName.trim(),
        source_branch: selectedBranch || selectedRepo.default_branch,
      });
      setNewBranchName('');
      const updatedBranches = await githubService.listBranches(selectedRepo.owner, selectedRepo.name);
      setBranches(updatedBranches);
      setNotice('Created GitHub branch.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create branch.');
    } finally {
      setIsBusy(false);
    }
  };

  const handlePush = async (event: FormEvent) => {
    event.preventDefault();
    if (!isNumericCloudProject || !commitMessage.trim()) return;
    setIsBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await githubService.pushProject(String(projectId), {
        commit_message: commitMessage.trim(),
        branch: pushBranch.trim() || undefined,
      });
      setCommitMessage('');
      setNotice(
        `Pushed ${res.files_committed} file(s) to ${res.repository_full_name}@${res.branch} (${res.commit_sha.slice(0, 7)}).`
      );
      await loadGitHubState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub push failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handlePull = async () => {
    if (!isNumericCloudProject) return;
    setIsBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await githubService.pullProject(String(projectId));
      setNotice(
        `Pulled ${res.repository_full_name}@${res.branch} (+${res.added_files} / ~${res.updated_files} / -${res.deleted_files}).`
      );
      await onProjectSynced?.();
      await loadGitHubState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub pull failed.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="GitHub Integration"
      description={
        projectName
          ? `Connect GitHub, import repositories, or sync ${projectName}.`
          : 'Connect your GitHub account to browse branches, commits, and import repositories.'
      }
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadGitHubState()}
            disabled={isLoading || isBusy}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            Refresh
          </Button>
          <Button variant="primary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-left text-xs">
        {error ? (
          <div className="rounded-lg border border-[var(--cs-coral)]/40 bg-[var(--cs-coral)]/12 px-3 py-2 text-[var(--cs-coral-text)]">
            {error}
          </div>
        ) : null}

        {notice ? (
          <div className="flex items-center gap-2 rounded-lg border border-[var(--cs-emerald)]/40 bg-[var(--cs-emerald)]/12 px-3 py-2 text-[var(--cs-navy)]">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--cs-logo-emerald)]" />
            <span>{notice}</span>
          </div>
        ) : null}

        {isLoading && !connection ? (
          <div className="flex items-center justify-center py-8">
            <Spinner size="md" label="Loading GitHub connection" />
          </div>
        ) : !connection?.connected ? (
          <div className="rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-[var(--cs-navy)]">GitHub Account Not Connected</p>
                <p className="mt-1 text-[var(--cs-muted)]">
                  Authorize CodeSpacce via OAuth to list repositories, manage branches, import files, and push/pull changes.
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleConnect()}
                disabled={isBusy}
                leftIcon={<Link2 className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Connect GitHub
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Connection Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] px-3.5 py-2.5">
              <div>
                <p className="font-semibold text-[var(--cs-navy)]">
                  Connected as @{connection.github_login ?? 'github-user'}
                </p>
                <p className="text-[11px] text-[var(--cs-muted)]">
                  Scopes: {connection.scopes.join(', ') || 'read:user repo'}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleDisconnect()}
                disabled={isBusy}
                leftIcon={<Unlink className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Disconnect
              </Button>
            </div>

            {/* Project Push / Pull Sync Section */}
            {syncStatus ? (
              <div className="rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[var(--cs-navy)]">
                      Linked Repo: {syncStatus.repository_full_name} ({syncStatus.branch})
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--cs-muted)]">
                      {syncStatus.in_sync
                        ? 'Project matches remote HEAD.'
                        : `${syncStatus.local_changed_paths.length} local change(s) • remote ${
                            syncStatus.remote_changed ? 'ahead' : 'unchanged'
                          }`}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handlePull()}
                    disabled={isBusy || !canSync}
                    leftIcon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Pull Latest
                  </Button>
                </div>

                {canSync ? (
                  <form onSubmit={(e) => void handlePush(e)} className="mt-3 flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={commitMessage}
                      onChange={(e) => setCommitMessage(e.target.value)}
                      placeholder="Commit message (e.g. Update solution)"
                      className="h-8 min-w-[200px] flex-1 rounded-lg border border-[var(--cs-border)] bg-white/80 px-2.5 text-xs text-[var(--cs-navy)] dark:bg-[#0f1722]"
                    />
                    <input
                      type="text"
                      value={pushBranch}
                      onChange={(e) => setPushBranch(e.target.value)}
                      placeholder="Branch"
                      className="h-8 w-32 rounded-lg border border-[var(--cs-border)] bg-white/80 px-2.5 text-xs text-[var(--cs-navy)] dark:bg-[#0f1722]"
                    />
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={isBusy || !commitMessage.trim()}
                      leftIcon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
                    >
                      Push
                    </Button>
                  </form>
                ) : null}
              </div>
            ) : null}

            {/* Repositories Browser */}
            <div className="rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[var(--cs-navy)]">Repositories</p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (searchTimerRef.current !== null) {
                      window.clearTimeout(searchTimerRef.current);
                      searchTimerRef.current = null;
                    }
                    void searchRepositories(repoSearch);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="search"
                    value={repoSearch}
                    onChange={(e) => {
                      const nextQuery = e.target.value;
                      setRepoSearch(nextQuery);
                      if (searchTimerRef.current !== null) {
                        window.clearTimeout(searchTimerRef.current);
                      }
                      searchTimerRef.current = window.setTimeout(() => {
                        searchTimerRef.current = null;
                        void searchRepositories(nextQuery);
                      }, 300);
                    }}
                    placeholder="Filter repositories..."
                    className="h-7 rounded-lg border border-[var(--cs-border)] bg-white/80 px-2.5 text-xs text-[var(--cs-navy)] dark:bg-[#0f1722]"
                  />
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    disabled={isLoading}
                  >
                    Search
                  </Button>
                </form>
              </div>

              {repos.length === 0 ? (
                <p className="py-3 text-[var(--cs-muted)]">No repositories returned.</p>
              ) : (
                <ul className="max-h-40 space-y-1 overflow-y-auto pr-1">
                  {repos.map((repo) => {
                    const active = selectedRepo?.id === repo.id;
                    return (
                      <li key={repo.id}>
                        <button
                          type="button"
                          onClick={() => void loadRepoDetails(repo)}
                          className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left transition-colors ${
                            active
                              ? 'border-[var(--cs-emerald)] bg-[var(--cs-emerald)]/10'
                              : 'border-[var(--cs-border)] hover:border-[var(--cs-border-hover)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[var(--cs-navy)]">
                              {repo.full_name}
                            </p>
                            <p className="truncate text-[11px] text-[var(--cs-muted)]">
                              Default: {repo.default_branch} {repo.private ? '• Private' : '• Public'}
                            </p>
                          </div>
                          <a
                            href={repo.html_url}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="ml-2 text-[var(--cs-muted)] hover:text-[var(--cs-navy)]"
                            aria-label={`Open ${repo.full_name} on GitHub`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Selected Repo Import, Branches & Commits */}
            {selectedRepo ? (
              <div className="space-y-3 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[var(--cs-navy)]">{selectedRepo.full_name}</p>
                    <p className="text-[11px] text-[var(--cs-muted)]">
                      Branch &amp; commit inspector
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Repository branch"
                      value={selectedBranch}
                      onChange={(e) => {
                        const nextBranch = e.target.value;
                        setSelectedBranch(nextBranch);
                        void githubService
                          .listCommits(selectedRepo.owner, selectedRepo.name, { branch: nextBranch })
                          .then((res) => setCommits(res.items))
                          .catch(() => {});
                      }}
                      className="h-8 rounded-lg border border-[var(--cs-border)] bg-white/80 px-2 text-xs text-[var(--cs-navy)] dark:bg-[#0f1722]"
                    >
                      {branches.length > 0 ? (
                        branches.map((b) => (
                          <option key={b.name} value={b.name}>
                            {b.name}
                          </option>
                        ))
                      ) : (
                        <option value={selectedRepo.default_branch}>
                          {selectedRepo.default_branch}
                        </option>
                      )}
                    </select>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void handleImportRepo()}
                      leftIcon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                    >
                      Import Project
                    </Button>
                  </div>
                </div>

                <form onSubmit={(e) => void handleCreateBranch(e)} className="flex items-center gap-2">
                  <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--cs-muted)]" />
                  <input
                    type="text"
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="New branch name (from selected branch)"
                    className="h-8 flex-1 rounded-lg border border-[var(--cs-border)] bg-white/80 px-2.5 text-xs text-[var(--cs-navy)] dark:bg-[#0f1722]"
                  />
                  <Button type="submit" variant="secondary" size="sm" disabled={isBusy || !newBranchName.trim()}>
                    Create Branch
                  </Button>
                </form>

                {commits.length > 0 ? (
                  <div>
                    <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--cs-muted)]">
                      <GitCommit className="h-3.5 w-3.5" />
                      <span>Recent Commits</span>
                    </p>
                    <ul className="max-h-32 space-y-1 overflow-y-auto text-[11px]">
                      {commits.slice(0, 8).map((commit) => (
                        <li
                          key={commit.sha}
                          className="flex items-center justify-between gap-2 rounded border border-[var(--cs-border)] px-2 py-1"
                        >
                          <span className="truncate text-[var(--cs-navy)]">{commit.message}</span>
                          <span className="shrink-0 font-mono text-[var(--cs-muted)]">
                            {commit.short_sha}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </Modal>
  );
}
