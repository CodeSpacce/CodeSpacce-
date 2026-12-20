# Developer 4 — Pre-Merge & Pre-Release Security Checklist

- [x] **No secrets in repository**: Verified zero OAuth secrets, PATs, Fernet keys, `.env`, or private keys staged or untracked in `CodeSpacce-`.
- [x] **Path traversal & ZIP Slip guards**: `normalize_relative_posix_path`, `validate_entry_name`, and `sanitize_download_filename` enforced at validation and export boundaries.
- [x] **Archive & import DoS bounds**: `max_file_content_bytes`, `max_export_archive_bytes`, `max_export_file_count`, `github_max_import_bytes`, `github_max_import_files` enforced.
- [x] **No arbitrary code execution**: GitHub import/sync uses GitHub Git Data REST API via `httpx.Client`, rejecting symlinks (`120000`) and submodules (`160000`).
- [x] **Token encryption & redaction**: `TokenCrypto` uses `Fernet`/`MultiFernet`; `GitHubConnectionDTO.__repr__` and response schemas redact encrypted tokens.
- [x] **AuthN / AuthZ separation**: GitHub OAuth requires `get_authenticated_user` and binds state JWT to `user_id`; sharing RBAC stays disabled until Developer 2 approves DB migration.
- [x] **Share link hashing**: Raw share tokens returned once at creation and stored strictly as SHA-256 hashes.
- [ ] **Pending production deployment checks** (blocked until merge & staging setup):
  - Set `COOKIE_SECURE=true` in production `.env`.
  - Generate distinct `JWT_SECRET_KEY` (≥ 32 chars) and `GITHUB_TOKEN_ENCRYPTION_KEY` (Fernet key).
  - Verify PostgreSQL `alembic upgrade head` & rollback plan on staging before production.
