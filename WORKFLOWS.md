# Engineering Workflows

## 1. Discovery / inspection
1. Confirm repository root and current branch.
2. Run `git status --short --branch`; preserve all existing changes.
3. Inspect top-level files, README, manifests and tests.
4. Trace relevant request flow end-to-end.
5. Record file-path evidence in MEMORY.md.
6. Identify ownership/dependencies and update PENDING.md.
7. Do not edit code during a read-only inspection task.

## 2. Planning
1. Write outcome and acceptance criteria.
2. Identify impacted modules and contracts.
3. Compare reuse vs new implementation.
4. List files expected to change.
5. Record material trade-offs in DECISIONS.md.
6. Obtain approval for schema/API/security/destructive changes.

## 3. Implementation
1. Work on a focused feature branch.
2. Make the smallest coherent change.
3. Keep routers/controllers thin and business logic testable.
4. Validate input and authorization at the server boundary.
5. Never expose secrets or trust client-supplied ownership.
6. Avoid unrelated formatting/refactors.
7. Add tests alongside the change.

## 4. Testing
- Run tests inside the project virtual environment (system Python on Developer 4's workstation does not include `pytest` by default).
- Run the smallest relevant test first, then the full relevant suite.
- Include success, invalid input, unauthenticated, unauthorized, not found, conflict and upstream failure cases as relevant.
- For GitHub: revoked token, rate limit, timeout, permission denial and non-fast-forward/conflict.
- For files: traversal attempts, symlinks where relevant, oversized files/archives, invalid paths and unauthorized access.
- For sharing: viewer/editor/owner matrix, expired/revoked link and cross-tenant access.
- Record exact commands and results; never claim tests passed if not run.

## 5. Debugging
1. Reproduce with a minimal case.
2. Capture sanitized logs and request IDs.
3. Identify expected vs actual behaviour.
4. Trace the flow to the first incorrect boundary.
5. Form a testable hypothesis.
6. Add a regression test before or with the fix.
7. Verify fix and adjacent failure paths.
8. Record unresolved risks.

## 6. Code review
- Review correctness, security, authorization, data loss, concurrency, API compatibility and observability.
- Inspect full diff, not only summary.
- Check for credentials, generated files and unrelated changes.
- Require tests for branches, parsers, sync logic and security-sensitive paths.

## 7. Deployment
- Deploy only through the team's approved pipeline.
- Confirm environment, migrations, backup/rollback and secrets configuration.
- Use staging first.
- Verify health checks, logs, metrics and critical user flows.
- Obtain explicit approval before production deployment.
- Record release version, migration status and rollback plan.

## 8. Git hygiene
- Never use `git reset --hard`, `git clean -fd`, force push or history rewriting without explicit approval.
- Never stage all files blindly (`git add .`) when the working tree contains other developers' work.
- Inspect staged diff before committing.
