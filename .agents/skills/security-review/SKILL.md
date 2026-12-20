---
name: security-review
description: >-
  Perform targeted security reviews for CodeSpacce Developer 4 features:
  authorization boundaries, OAuth/PAT token handling, ZIP/path traversal,
  execution host isolation, and secret-leak prevention.
---

# Security Review Skill

Use before finalizing or approving changes in GitHub integration, file/project management, ZIP exports, or project sharing.

## Checklist

1. **Authentication and authorization**:
   - Confirm server-side identity dependency injection on every route.
   - Verify owner/editor/viewer authorization on every read, write, export, and share endpoint; do not leak project existence (`404` vs `403` policy consistent with existing API).
2. **Secrets and tokens**:
   - Confirm GitHub OAuth/PAT tokens and share secrets are stored encrypted or hashed server-side and never returned in API responses, error messages, logs, or tracked files.
   - Check git status/diff for `.env`, `*.pem`, `*.key`, `credentials.json`, or local MCP configs.
3. **File and archive safety**:
   - Reject `..`, absolute paths, null bytes, and symlink escapes; canonicalize paths inside the intended storage root or virtual tree.
   - Enforce per-file size, total archive size, file count, and compression-ratio limits on uploads and ZIP exports.
4. **Execution and SSRF safety**:
   - Never execute arbitrary repository contents or user-supplied code on the API host (compiler execution belongs to Developer 3's sandboxed Docker executor).
   - Validate and restrict outbound GitHub/OAuth URLs and webhook/redirect targets.
5. **Diff hygiene**:
   - Confirm no stack traces leak to clients and no unrelated/other-developer files were modified.
