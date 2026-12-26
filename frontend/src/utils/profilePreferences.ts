const LOCAL_GITHUB_STORAGE_KEY = 'codespacce-local-github-handles-v1';

type GithubHandleMap = Record<string, string>;

function normalizeEmailKey(email: string): string {
  return email.trim().toLowerCase();
}

function readGithubMap(): GithubHandleMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_GITHUB_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as GithubHandleMap) : {};
  } catch {
    return {};
  }
}

export function saveLocalGithubHandle(email: string, github: string | undefined): void {
  const key = normalizeEmailKey(email);
  if (!key || typeof window === 'undefined') return;
  try {
    const map = readGithubMap();
    const trimmed = github?.trim();
    if (trimmed) {
      map[key] = trimmed;
    } else {
      delete map[key];
    }
    window.localStorage.setItem(LOCAL_GITHUB_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function getLocalGithubHandle(email: string | undefined | null): string | undefined {
  if (!email) return undefined;
  const key = normalizeEmailKey(email);
  if (!key) return undefined;
  return readGithubMap()[key];
}
