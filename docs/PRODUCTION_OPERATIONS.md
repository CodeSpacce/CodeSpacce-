# CodeSpacce Production Operations & Deployment Runbook

This runbook reflects the verified CodeSpacce production architecture on `integration/all-developers`.

---

## 1. Production Architecture

- **Edge Proxy (`nginx` in `deploy/nginx.tls.conf`):** Terminates TLS (`443`), redirects HTTP (`80`) -> HTTPS, serves the built React/Vite SPA (`frontend`), and proxies `/api/*` -> `backend:8000`. Never exposes `:8001` publicly.
- **Backend API (`backend/app/main.py`, port `8000`):** FastAPI + SQLAlchemy 2.0 + `pg8000`/`psycopg`. Middleware stack (outer -> inner): `SecurityHeadersMiddleware`, `CORSMiddleware`, `MaxBodySizeMiddleware` (`2 MiB` default, `16 MiB` `/compiler/*`), `SelectiveGZipMiddleware` (`>= 1000` bytes, bypassing `application/zip` exports).
- **Database (`postgres:16-alpine`, port `5432` internal):** Persistent `postgres_data` volume on `backend_internal` network.
- **Compiler Engine (`app/main.py`, port `8001` internal):** Isolated FastAPI execution service authenticated via `X-Compiler-Internal-Token`. Runs user code inside ephemeral `--network none`, `--read-only`, `--cap-drop ALL`, `--security-opt no-new-privileges`, non-root sandbox containers via `docker-policy-proxy`.

---

## 2. Environment Configuration

- **`ENVIRONMENT=production`** (or `staging`) enables fail-fast `Settings` validation in `backend/app/database/config.py` and fail-closed `validate_compiler_startup_security()` in `app/main.py`.
- **`COOKIE_SECURE=true`**, **`COOKIE_SAMESITE=lax`** (or `strict`), **`SQL_ECHO=false`**.
- **`FRONTEND_URL`** and **`CORS_ALLOWED_ORIGINS`**: explicit `https://` origins only (wildcards `*` and `https://*.*` are rejected).
- **`TRUST_PROXY_HEADERS=true`**: enable **only** when `backend` is strictly isolated behind the bundled Nginx TLS proxy (`X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto https`). Default is `false`.
- **Database Pool (`backend/app/database/session.py`):** `pool_pre_ping=True`, `pool_recycle=1800`, `pool_timeout=30` on PostgreSQL.

---

## 3. Required Secrets

Generate strong random secrets (never commit real values):
```bash
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```
- `POSTGRES_PASSWORD`: strong DB password.
- `JWT_SECRET_KEY`: `>= 32` chars, high entropy (enforced at startup in `production`/`staging`).
- `COMPILER_INTERNAL_TOKEN`: `>= 16` chars, high entropy, identical on `backend` and `compiler` (enforced fail-closed at startup in `production`/`staging`).
- Optional integrations: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_TOKEN_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SMTP_HOST`, `SMTP_FROM_EMAIL`, `CODESPACCE_AI_API_KEY`.

---

## 4. Deployment Procedure

1. Copy and populate `deploy/.env.prod` from `deploy/.env.prod.example`.
2. Build and start the stack:
   ```bash
   docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml up -d --build
   ```
3. Run Alembic migrations (see Section 6) before routing public traffic.
4. Verify `/health` and `/health/db` return HTTP `200`.

---

## 5. Database Backup and Restoration

- **Backup:**
  ```bash
  docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml exec -T postgres \
    pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom > "backup-$(date +%Y%m%d-%H%M%S).dump"
  ```
- **Restore (into target DB):**
  ```bash
  docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml exec -T postgres \
    pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists < backup-file.dump
  ```

---

## 6. Migration Procedure

1. Confirm single Alembic head (`e1f2a3b4c5d6` or newer):
   ```bash
   docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml exec backend \
     python -m alembic heads
   ```
2. Apply migrations:
   ```bash
   docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml exec backend \
     python -m alembic upgrade head
   ```
3. Confirm `alembic current` matches `heads`.

---

## 7. Health Checks

- **Backend liveness:** `GET /health` -> `200 {"status":"healthy"}`
- **Backend DB readiness:** `GET /health/db` -> `200 {"status":"healthy","database":"connected"}` (or `503`)
- **Compiler liveness (internal):** `GET http://compiler:8001/health` -> `200`
- **Compiler queue & worker status (requires `X-Compiler-Internal-Token`):** `GET /queue/status`, `GET /metrics?format=prometheus`

---

## 8. Monitoring and Logs

- **Assistant fallback logs (`app.assistant`):** structured warnings (`category`, `provider`, `model`, `request_id`, `status_code`/`error_type`, `fallback_used=true`) with prompts, code, API keys, and headers redacted.
- **Multi-worker rate-limit warning (`app.startup`):** emitted when `WEB_CONCURRENCY > 1` or `UVICORN_WORKERS > 1`, noting `SlidingWindowRateLimiter` and `CompilerUserQuotaLimiter` are process-local in-memory counters.
- **Compiler telemetry:** `/metrics` exposes queue depth, execution durations, and failure counters (authenticated via `X-Compiler-Internal-Token`).
- **Never log:** passwords, JWTs, OTPs, `COMPILER_INTERNAL_TOKEN`, `Authorization` headers, or user source code.

---

## 9. Incident Response

1. **Suspected secret compromise:** Rotate `JWT_SECRET_KEY` (invalidates active access tokens), `COMPILER_INTERNAL_TOKEN` (restart `backend` + `compiler` together), and/or DB/OAuth/GitHub secrets; check `auth_sessions` and `share_links` for revocation.
2. **Abuse / DoS:** Check Nginx `compiler_api_limit`, backend HTTP `429` (`Retry-After`) logs, and `GET /queue/status` on compiler.
3. **Compiler escape / anomalous container:** Stop `compiler` and `docker-policy-proxy`, inspect `docker ps -a --filter label=com.codespacce.managed=true`, and preserve logs before cleanup.

---

## 10. Rollback Procedure

1. Roll back application image/tag in `deploy/docker-compose.prod.yml` and redeploy `backend`/`compiler`/`frontend`.
2. Only downgrade Alembic (`alembic downgrade <rev>`) if the schema change is incompatible with the previous release; otherwise prefer forward-compatible migrations or restore from the pre-deploy `pg_dump`.

---

## 11. Compiler Troubleshooting

- **HTTP `401` / `503` between `backend` and `compiler`:** Verify `COMPILER_INTERNAL_TOKEN` matches identically on both services and `ENVIRONMENT=production` is set.
- **Queue saturation (`503`):** Inspect `COMPILER_MAX_CONCURRENT` (default `4`), `COMPILER_MAX_QUEUE_DEPTH` (default `32`), and `docker-policy-proxy` connectivity (`DOCKER_HOST=tcp://docker-policy-proxy:2375`).
- **Missing sandbox image:** `executor.py` uses `--pull never`; ensure all runtime images (`python:3.13-slim`, `gcc:14`, `eclipse-temurin:21-jdk`, `node:24-bookworm-slim`, `php:8.4-cli`, `ruby:3.4-slim`, `golang:1.26-bookworm`) are pre-pulled on the worker node.

---

## 12. Common Operational Failures

| Symptom | Likely Cause | Resolution |
| :--- | :--- | :--- |
| Backend fails startup (`ValidationError`) | Missing/weak `JWT_SECRET_KEY`, `COMPILER_INTERNAL_TOKEN`, `COOKIE_SECURE=false`, or `http://` CORS in `production`/`staging` | Set strong secrets and HTTPS URLs in `.env.prod` |
| Compiler fails startup (`RuntimeError`) | Missing/weak `COMPILER_INTERNAL_TOKEN` in `production`/`staging` | Set matching `>= 16`-char `COMPILER_INTERNAL_TOKEN` |
| Browser cannot read `X-Total-Count` | Stripped by reverse proxy | Ensure Nginx passes response headers unchanged (CORS `expose_headers` already includes `X-Total-Count`) |
| ZIP export returns `413` | Archive exceeds `MAX_EXPORT_FILE_COUNT` (`1000`) or `MAX_EXPORT_ARCHIVE_BYTES` (`25 MiB`) | Export smaller folder subtrees or adjust limits safely |
