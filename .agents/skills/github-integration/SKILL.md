---
name: github-integration
description: >-
  Design, implement, and test CodeSpacce GitHub OAuth/App connections,
  repository discovery/import, branch operations, and conflict-safe sync.
---

# GitHub Integration Skill

Use when implementing GitHub account connection, repository discovery/import, branches, commits, push/pull or sync status.

- Inspect existing auth, token storage, project model and Git strategy first.
- Compare OAuth App and GitHub App based on user vs installation access; record decision before implementation.
- Request minimum permissions/scopes.
- Keep access/refresh tokens server-side, encrypted using approved infrastructure; never expose to browser or logs.
- Handle token revocation, rate limits, pagination, timeouts, retries and upstream errors.
- Define import and sync semantics, idempotency and conflict handling.
- Test permission denial, revoked token, rate limiting, network failure and non-fast-forward conflicts.
