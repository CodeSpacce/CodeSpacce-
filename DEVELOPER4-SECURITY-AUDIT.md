# Developer 4 — Security Audit Report

- **Audit date**: 2026-12-20
- **Branch**: `developer-4`
- **Scope**: All Developer 4 modules under `backend/app/` and tests under `backend/tests/`

---

## 1. Security Controls Verified

| Risk Area | Implementation Control | Evidence Path & Symbol | Test Verification |
|---|---|---|---|
| **Authentication separation** | GitHub OAuth requires `Depends(get_authenticated_user)` and binds signed state JWT `sub` to `current_user.id` + HttpOnly state cookie | `backend/app/services/github_oauth_service.py` (`initiate_github_connect`, `complete_github_callback`) | `test_github_oauth_connect_csrf_isolation_and_disconnect` (403 on cross-user callback, 400 on tampered state) |
| **Open-redirect prevention** | `_validate_safe_redirect` restricts callback redirect URLs to `settings.frontend_url` origin or relative `/` paths | `backend/app/services/github_oauth_service.py` | `test_github_oauth_connect_csrf_isolation_and_disconnect` (400 on external redirect) |
| **Token encryption at rest** | `TokenCrypto` (`Fernet` / `MultiFernet` AES-128-CBC + HMAC-SHA256); explicit error when key missing; `GitHubConnectionDTO.__repr__` redacts ciphertext | `backend/app/services/token_crypto.py`, `backend/app/integrations/backend_contracts.py` | `test_token_crypto_encrypt_decrypt_roundtrip`, `test_token_crypto_key_rotation_and_failures`, `test_github_connection_repr_redacts_encrypted_token` |
| **Collaborator token isolation** | `get_decrypted_user_token` queries strictly by calling `user_id`; GitHub sync/push/pull require `ProjectRole.OWNER` | `backend/app/services/github_oauth_service.py`, `github_sync_service.py` | `test_github_push_and_pull_sync_and_conflict_handling` (editor receives 403) |
| **ZIP Slip & path traversal** | `normalize_relative_posix_path` and `validate_entry_name` reject `..`, `/`, `\`, drive letters, control bytes, Windows reserved names; `export_service` re-validates every entry | `backend/app/services/file_security.py`, `export_service.py` | `test_file_security.py` (28 tests), `test_export_rejects_traversal_and_oversized_archives` |
| **Download header hardening** | `sanitize_download_filename`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Content-Disposition: attachment` | `backend/app/routes/exports.py`, `file_security.py` | `test_single_file_download_success_headers_and_auth` |
| **Archive / import DoS limits** | Bounded `max_file_content_bytes`, `max_export_archive_bytes`, `max_export_file_count`, `github_max_import_bytes`, `github_max_import_files`, `SpooledTemporaryFile` | `backend/app/services/export_service.py`, `github_import_service.py` | `test_export_rejects_traversal_and_oversized_archives` (413) |
| **No API-host code execution** | GitHub import/sync reads GitHub REST trees/blobs in memory; rejects `120000` symlinks and `160000` submodules; never runs `git` hooks or repo scripts | `backend/app/services/github_import_service.py` | `test_github_import_security_and_rollback` (symlink rejected with 400 + rollback) |
| **Share link & RBAC security** | `ShareLink` stores SHA-256 `token_hash` only; raw token returned once; expiry/revocation/single-use enforced; RBAC gated until Dev 2 migration approval | `backend/app/services/sharing_service.py`, `authorization_service.py` | `test_sharing.py` (3 tests) |
| **Optimistic concurrency** | Atomic version/timestamp comparison (`409 Conflict`) preventing silent overwrites across collaborators and GitHub pulls | `backend/app/services/concurrency_service.py`, `github_sync_service.py` | `test_optimistic_concurrency_detects_stale_version_and_timestamp`, `test_github_push_and_pull_sync_and_conflict_handling` |

---

## 2. Residual Risks & Pre-Production Requirements
1. **Database persistence & Alembic migrations (BLOCKED on `origin/Backend` merge + Dev 2 approval)**: Current tests execute against `InMemoryWorkspaceStore`; SQLAlchemy persistence (`SqlAlchemyWorkspaceRepository`) and PostgreSQL `SELECT ... FOR UPDATE` concurrency tests must run once `origin/Backend` merges and migrations are approved.
2. **GitHub OAuth App live sandbox check (BLOCKED on OAuth credentials)**: All GitHub HTTP flows were tested with `httpx.MockTransport` — live GitHub sandbox verification requires real test OAuth App credentials in untracked `.env`.
3. **Production secret management**: Ensure `GITHUB_TOKEN_ENCRYPTION_KEY`, `GITHUB_CLIENT_SECRET`, and `JWT_SECRET_KEY` are injected via environment/secret manager with `COOKIE_SECURE=true` in production.
