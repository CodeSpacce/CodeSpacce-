---
name: file-management
description: >-
  Implement and review CodeSpacce workspace file/folder operations, uploads,
  downloads, and ZIP exports with server-side authorization and path-traversal
  protections.
---

# File Management Skill

Use for workspace/project file and folder operations, uploads, downloads and ZIP exports.

- Reuse the existing storage abstraction and ownership model.
- Treat all names, paths, metadata and file bytes as untrusted.
- Enforce per-project authorization server-side.
- Prevent path traversal, unsafe symlink handling, archive extraction attacks and oversized uploads/exports.
- Define limits for file size, archive size, file count and request duration.
- Use streaming for large files where supported.
- Preserve atomicity or document partial-failure semantics.
- Test invalid paths, traversal attempts, oversized payloads and cross-user access.
