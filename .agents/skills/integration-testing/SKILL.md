---
name: integration-testing
description: >-
  Write and run pytest and FastAPI TestClient integration tests for CodeSpacce
  Developer 4 endpoints, covering authorization, validation, conflicts,
  rate limits, and mocked upstream GitHub/storage failures.
---

# Integration Testing Skill

Use when adding or running tests for CodeSpacce FastAPI routes, services, file exports, GitHub integration, or project sharing.

## Steps

1. **Match repository test conventions**:
   - Inspect existing tests (`tests/test_execution_*.py` on `developer-4`; `backend/tests/` once `Backend` is merged) and use `pytest` + `fastapi.testclient.TestClient` / `httpx`.
   - Use the project virtual environment (do not assume system Python has `pytest` installed).
2. **Required test coverage matrix**:
   - **Success paths**: happy-path CRUD, export, GitHub import/sync, and share flows.
   - **Validation (`422` / `400`)**: missing fields, whitespace-only values, invalid paths, oversized payloads.
   - **AuthN / AuthZ (`401` / `403` / `404`)**: unauthenticated caller, wrong user/tenant, revoked/expired share token, viewer attempting write.
   - **Conflicts (`409`)**: duplicate names, stale revision / non-fast-forward Git updates.
   - **Upstream / infra failures (`429` / `502` / `503` / timeout)**: mocked GitHub rate limits, revoked OAuth tokens, network timeouts, unavailable storage.
3. **Isolation**:
   - Mock external GitHub network calls; never hit live production GitHub accounts in automated unit/integration tests.
   - Verify no temporary test files or secrets remain in the working tree.
4. **Reporting**:
   - Report the exact `pytest` command run, pass/fail/skip counts, and any suites not run.
