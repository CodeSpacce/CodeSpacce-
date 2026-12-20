# Single-File Downloads & Streaming ZIP Exports — Implementation Report

- **Implemented on**: `developer-4` (2026-12-20)
- **Files created**:
  - `backend/app/services/file_security.py`
  - `backend/app/schemas/export.py`
  - `backend/app/services/export_service.py`
  - `backend/app/routes/exports.py`
  - `backend/tests/test_file_security.py`
  - `backend/tests/test_exports.py`

## Endpoints Implemented
1. `GET /projects/{project_id}/files/{file_id}/download` — Single-file UTF-8 download with `Content-Disposition: attachment; filename="..."`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`.
2. `GET /projects/{project_id}/export` — Streaming ZIP archive of an entire project (`StreamingResponse`, `SpooledTemporaryFile` at 5 MiB spool threshold, `ZIP_DEFLATED`).
3. `GET /projects/{project_id}/folders/{folder_id}/export` — Streaming ZIP archive scoped to a folder subtree.

## Security & Limits Enforced
- Server-side authorization via `require_project_role(..., min_role=ProjectRole.VIEWER)` — strictly owner-only while `store.rbac_enabled()` is `False` (until Developer 2 approves Prompt 12 RBAC migration).
- Cross-project `file_id` / `folder_id` isolation (`404`).
- Defense-in-depth POSIX relative path normalization (`normalize_relative_posix_path`) on every archive entry, rejecting `..`, `/`, `\`, drive letters, control characters, and Windows reserved filenames.
- `sanitize_download_filename` strips quotes, semicolons, and path separators from `Content-Disposition` filenames.
- Configurable caps in `Developer4Settings`: `max_file_content_bytes` (1 MiB), `max_export_archive_bytes` (25 MiB), `max_export_file_count` (1000), returning HTTP `413` when exceeded.
- Empty projects yield valid empty ZIPs; empty folders are preserved as explicit directory entries (`dir/`).
