# Developer 4 — Engineering Plan

## Mission
Deliver secure, reliable GitHub integration, project/file management, project export and collaboration features that integrate with the existing coding-platform architecture.

## Constraints and assumptions
- Verified branch state: `developer-4` (`91b26b3`, matching `origin/main`) currently contains only the Compiler Engine (`app/`).
- Unmerged teammate branches exist on `origin`: `origin/Backend` (`backend/` FastAPI + PostgreSQL + SQLAlchemy + Alembic + Auth/Projects/Folders/Files) and `origin/frontend-final` / `origin/dhairya` (React 19 + TypeScript + Vite).
- Developer 2 owns shared auth/database/core backend infrastructure and has initial `projects`/`folders`/`files` APIs on `origin/Backend`. Confirm ownership and merge strategy before changing or extending those modules.
- No feature implementation begins until `origin/Backend` / `origin/frontend-final` integration, API ownership, and contracts are agreed.

## Workstreams

### W0 — Repository discovery (Baseline completed on `developer-4`; remote branch reconciliation pending)
- Inspected git status, branches, remotes, top-level tree, `app/`, `tests/`, and `README.md`.
- Mapped unmerged remote branch manifests (`origin/Backend`, `origin/frontend-final`, `origin/compiler-execution-engine`) read-only.
- Recorded file-path evidence in `MEMORY.md`.
**Remaining W0 exit:** inspect `origin/Backend` auth/projects/folders/files implementations in detail once reconciled/merged, and review architecture map with team so no duplicate systems are built.

### W1 — Contracts and domain design
- Define Project, File/Folder, GitHubConnection, RepositoryLink, Share, Membership/Invitation concepts only if not already present.
- Define resource ownership and role matrix.
- Agree REST endpoints, payloads, errors, pagination and sync semantics.
**Exit:** reviewed API contract and accepted decision records.

### W2 — File/project management
- Create/list/read/update/delete files and folders according to existing storage design.
- Validate paths, names, size, encoding and MIME handling.
- Enforce owner/member permissions server-side.
- Add safe download and ZIP export with archive limits and path traversal defence.
**Exit:** tests cover normal, invalid, unauthorized, missing, conflict and oversized cases.

### W3 — GitHub integration
- Choose OAuth App or GitHub App only after requirements review.
- Request least-privilege scopes/permissions.
- Store tokens encrypted using the project's approved secret/key-management design.
- Support connection lifecycle, repository listing/import, branch selection, status, commit/push/pull as approved.
- Handle rate limits, revoked tokens, upstream outages, non-fast-forward updates and merge conflicts.
**Exit:** end-to-end sandbox/test-account flow with no token leakage.

### W4 — Sharing/collaboration
- Define roles (initial proposal: owner, editor, viewer) and explicit permissions.
- Use unguessable share identifiers; support expiry/revocation if required.
- Check authorization on every API request and download.
- Define concurrent-edit and conflict behaviour; do not imply real-time co-editing unless implemented.
**Exit:** permission matrix tests and revocation tests pass.

### W5 — Integration and release
- Coordinate UI contract with Developer 1.
- Coordinate identity/storage contract with Developer 2.
- Coordinate code/project execution handoff with Developer 3.
- Add audit events, metrics and operational documentation.
**Exit:** staging acceptance checklist passed.

## Prioritization
P0: repository discovery, auth/storage ownership, authorization model, API contracts.
P1: file/project operations, download/export, GitHub connection/import.
P2: push/pull/branch workflows, sharing/invitations, advanced collaboration.

## Definition of Ready
- User story and acceptance criteria exist.
- Ownership and dependencies are known.
- Relevant existing code and tests have been inspected.
- API/data changes are reviewed by affected developers.
- Security/privacy implications are identified.

## Definition of Done
- Implementation matches accepted contract.
- Tests cover success and failure/security cases.
- Lint/type checks pass.
- Diff contains no unrelated changes or secrets.
- Docs/registers are updated.
- Reviewer and integration owner sign off.
