# ADR-0005 — GitHub Integration & Token Security Architecture

- **Status:** PROPOSED (Implementation logic ready; schema/migration & OAuth App credentials require team/user approval)
- **Date:** 2026-12-20
- **Owner:** Developer 4 (Reviewers: Developer 2 for DB/security, Developer 1 for UI flow)

---

## 1. Context & Problem
CodeSpacce users need to link their GitHub accounts, discover repositories and branches, import repositories into cloud projects, commit/push changes, and pull/sync upstream updates without executing untrusted repository code or leaking credentials.

Existing application authentication (`origin/Backend:backend/app/routes/auth.py`) uses **Google OAuth 2.0 / OIDC** for user login (`User.google_id`, `AuthSession`).

---

## 2. Decisions

### A. Strict Separation from CodeSpacce Login Identity
- Google OAuth remains the sole CodeSpacce login identity provider.
- GitHub OAuth initiation (`GET /github/connect`) requires an already-authenticated CodeSpacce user (`Depends(get_current_user)`).
- `GET /github/connect` persists a short-lived, single-use server-side `GitHubOAuthTransaction` (`jti`, `user_id`, `state_hash`, server-side PKCE `code_verifier`, `code_challenge`, `redirect_uri`, `redirect_to`, `expires_at`) and sets a signed `HttpOnly` `SameSite=Lax` state cookie JWT (`type="github_oauth_state"`, `sub=user_id`, `jti`, `state`, `code_challenge`, `redirect_to`, `exp`) scoped to `Path=/github/callback`.
- Because GitHub redirects the user's browser directly to `GET /github/callback` via top-level `GET` without an `Authorization: Bearer` header, `GET /github/callback` authenticates the OAuth transaction using the signed `HttpOnly` state cookie, constant-time `state` verification, JWT expiration, verified `user_id`, PKCE `code_verifier`/`code_challenge` verification, and atomic one-time `jti` consumption—never accepting a `user_id` query parameter.

### B. OAuth App vs. GitHub App
- **Recommended MVP choice:** **GitHub OAuth App** with least-privilege scopes (`read:user` + `repo` only when private repo push/pull is required, or `public_repo` for public-only workflows), while designing `GitHubConnection` columns (`refresh_token_encrypted`, `token_expires_at`, `installation_id`) to cleanly support upgrading to a **GitHub App** (fine-grained per-repo permissions + expiring user tokens) without breaking the model.
- **Trade-off:** OAuth Apps grant account-wide `repo` scope compared to per-repository GitHub App installations, so strict server-side isolation (`user_id` ownership check on every `GitHubConnection` lookup) and per-operation authorization are mandatory.

### C. Encrypted Token Storage (`TokenCrypto`)
- **Algorithm:** Authenticated symmetric encryption via `cryptography.fernet.Fernet` / `MultiFernet` (AES-128-CBC + HMAC-SHA256) keyed by `GITHUB_TOKEN_ENCRYPTION_KEY` (or comma-separated keys for zero-downtime key rotation via `MultiFernet`).
- **Missing-key behavior:** Fails explicitly (`MissingEncryptionKeyError`) before encrypting or decrypting; never falls back to plaintext or hardcoded default keys.
- **Key rotation:** Prepend a new Fernet key to `GITHUB_TOKEN_ENCRYPTION_KEY` (`new_key,old_key`), decrypt seamlessly with `MultiFernet`, and re-encrypt stored rows via a maintenance task before retiring `old_key`.
- **Prohibitions:** Plaintext tokens are never persisted, never returned in API responses, never placed in URLs, and never written to logs (`__repr__` redacts sensitive fields).

### D. Proposed Database Models (Pending Dev 2 Migration Approval)
1. **`GitHubConnection`** (`github_connections`):
   - `id`, `user_id` (unique FK `users.id CASCADE`), `github_user_id` (unique), `github_login`, `access_token_encrypted` (`Text`), `refresh_token_encrypted` (`Text` nullable), `token_type`, `scopes`, `token_expires_at`, `connected_at`, `updated_at`.
2. **`RepositoryLink`** (`repository_links`):
   - `id`, `project_id` (unique FK `projects.id CASCADE`), `github_connection_id` (FK `github_connections.id SET NULL` nullable), `repository_id`, `repository_full_name`, `default_branch`, `selected_branch`, `last_synced_sha`, `last_synced_at`, `sync_status`, `created_at`, `updated_at`.
3. **`GitHubOAuthTransaction`** (`github_oauth_transactions`):
   - `jti` (PK `String`), `user_id` (FK `users.id CASCADE`), `state_hash`, `code_verifier`, `code_challenge`, `redirect_uri`, `redirect_to`, `expires_at`, `created_at`, `consumed_at` (nullable, atomically set once to prevent replay).

### E. Safe Repository Operations
- **No host code execution:** Never invoke `git` hooks, repo scripts, or build commands on the API server; use synchronous `httpx.Client` against GitHub REST & Git Data APIs (trees, blobs, commits, refs) inside synchronous FastAPI routes.
- **Import guards:** Reject symlinks, `..`, absolute paths, null bytes, binary/non-UTF-8 files (according to storage policy), and repos exceeding max file count / byte size; roll back the entire DB transaction on any failure.
- **Conflict safety:** Compare remote HEAD SHA against `RepositoryLink.last_synced_sha` on push and pull; return `409 Conflict` on non-fast-forward or divergent edits; never force-push or silently overwrite user work.
