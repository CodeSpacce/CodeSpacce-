# GitHub OAuth Application Setup Guide (CodeSpace)

> **Current Status Notice:** No live GitHub OAuth application has been registered yet, and `github_router` is not yet mounted in `backend/app/main.py` pending Developer 2 approval of the PostgreSQL models (`GitHubConnection`, `RepositoryLink`), Alembic migration, and `SqlAlchemyWorkspaceRepository`. Use this guide to register the OAuth App credentials, configure `backend/.env`, and verify the integration once database wiring is completed.

---

## 1. Verified Backend Callback & Route Configuration

From inspecting the actual backend implementation:
- **Router definition** (`backend/app/routes/github.py`): `router = APIRouter(tags=["github"])` (no router prefix).
- **OAuth endpoints**:
  - `GET /github/connect`
  - `GET /github/callback`
  - `GET /github/connection`
  - `DELETE /github/connection`
- **Backend port**: `8000` (`backend/Dockerfile`, `API-CONTRACTS.md`).
- **Configured default callback URL** (`backend/app/database/config.py`, `backend/app/integrations/backend_contracts.py`, `backend/.env.example`):
  - `http://localhost:8000/github/callback`
- **Required minimum OAuth scopes** (`GITHUB_OAUTH_SCOPES`):
  - `read:user repo`
  - `read:user` reads the authenticated GitHub user's `id` and `login` via `GET /user`.
  - `repo` is the minimum GitHub OAuth App scope that supports listing private repositories, importing repository contents, and committing/pushing/pulling on public and private repositories. *(If only public repositories are ever needed, `read:user public_repo` may be used instead.)*

> **Important Backend-Handled Callback Architecture:**
> - `GET /github/connect` **requires** `Authorization: Bearer <access_token>` (called by the frontend via `fetch` with `credentials: 'include'`), generates the PKCE pair and CSRF `state`, persists the one-time server-side OAuth transaction (`GitHubOAuthTransaction` with `code_verifier`), and sets the signed `HttpOnly` `github_oauth_state` cookie (`SameSite=Lax`, `Path=/github/callback`).
> - The frontend then navigates the browser top-level (`window.location.assign(authorization_url)`) to GitHub.
> - GitHub redirects the user's browser directly to `http://localhost:8000/github/callback?code=...&state=...`. `GET /github/callback` does **not** require an `Authorization: Bearer` header—instead, it authenticates the OAuth transaction via the signed `HttpOnly` `github_oauth_state` cookie, constant-time `state` comparison, JWT expiration, verified `user_id` (`sub`), server-side PKCE `code_verifier`/`code_challenge` check, and atomic one-time `jti` transaction consumption before exchanging the code and redirecting (`302`) to `FRONTEND_URL`.
> - The **Authorization callback URL** configured in GitHub Developer Settings **must match `GITHUB_REDIRECT_URI` character-for-character** (same scheme, host, port, and path, with no `#` fragment).

---

## 2. Registering a New GitHub OAuth Application (Local Development)

1. **Open GitHub Developer Settings**:
   - Sign in to GitHub (`https://github.com`).
   - Click your profile avatar in the top-right corner and select **Settings**.
   - In the left sidebar, scroll down and click **Developer settings**.
2. **Navigate to OAuth Apps**:
   - Click **OAuth Apps** in the left sidebar.
   - Click **New OAuth App** (or **Register a new application** if you have none yet).
3. **Create the OAuth application** with these exact local values:
   - **Application name**: `CodeSpace Local Dev` *(or `CodeSpacce Local Dev`)*
   - **Homepage URL**: `http://localhost:5173`
   - **Application description** *(optional)*: `Local development OAuth app for CodeSpace GitHub repository integration.`
   - **Authorization callback URL**: `http://localhost:8000/github/callback`
   - Leave **Enable Device Flow** unchecked unless explicitly required.
4. Click **Register application**.
5. **Generate the Client Secret**:
   - Copy the **Client ID** shown on the application page.
   - Click **Generate a new client secret**.
   - Copy the **Client Secret** immediately — GitHub displays it only once.
   - **Never** commit the Client ID/Secret to Git, `.env.example`, frontend code, or documentation.

---

## 3. Environment Variable Configuration (`backend/.env`)

Create an untracked `backend/.env` file from `backend/.env.example` (already ignored by `.gitignore` and `backend/.gitignore`):

```bash
cp backend/.env.example backend/.env
```

Generate strong random keys locally (do not reuse example values):

```bash
# Generate JWT_SECRET_KEY (>= 32 chars)
python -c "import secrets; print(secrets.token_urlsafe(48))"

# Generate GITHUB_TOKEN_ENCRYPTION_KEY (32-byte URL-safe base64 Fernet key)
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Populate these variables in `backend/.env`:

| Variable | Local Development Value / Format | Purpose |
|---|---|---|
| `GITHUB_CLIENT_ID` | `<your-dev-oauth-app-client-id>` | GitHub OAuth App Client ID |
| `GITHUB_CLIENT_SECRET` | `<your-dev-oauth-app-client-secret>` | GitHub OAuth App Client Secret (backend-only) |
| `GITHUB_REDIRECT_URI` | `http://localhost:8000/github/callback` | Must match GitHub OAuth App **Authorization callback URL** |
| `GITHUB_OAUTH_SCOPES` | `read:user repo` | Space-delimited scopes sent on `/login/oauth/authorize` |
| `GITHUB_TOKEN_ENCRYPTION_KEY` | `<generated-fernet-key>` | `Fernet` / `MultiFernet` key(s) for encrypted token storage (supports comma-separated `new_key,old_key` rotation) |
| `JWT_SECRET_KEY` | `<generated-secret-32+-chars>` | Signs CodeSpace access JWTs and `github_oauth_state` state cookies |
| `FRONTEND_URL` | `http://localhost:5173` | CORS origin and allowed post-OAuth `redirect_to` origin |
| `COOKIE_SECURE` | `false` | `false` for local HTTP (`true` required in HTTPS production) |
| `COOKIE_SAMESITE` | `lax` | `lax` for local same-site dev (`none` requires `COOKIE_SECURE=true`) |
| `GITHUB_OAUTH_STATE_COOKIE_NAME` | `github_oauth_state` | Optional override (default shown) |
| `GITHUB_OAUTH_STATE_EXPIRE_MINUTES` | `10` | Optional state cookie TTL in minutes (1–60) |

> **Security Notes:**
> - `GITHUB_CLIENT_SECRET`, `GITHUB_TOKEN_ENCRYPTION_KEY`, and `JWT_SECRET_KEY` must stay strictly server-side in `backend/.env` or your production secret manager.
> - Confirm `git status` never lists `backend/.env`.

---

## 4. Starting the Backend

Run from the `backend/` directory so Python imports `backend/app` (not the root Compiler Engine `app/` on port `8001`):

```bash
cd backend
# Activate your virtual environment (e.g. .venv\Scripts\Activate.ps1 on Windows or source .venv/bin/activate on Linux/macOS)
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

*(Note: Ensure PostgreSQL is running via `docker compose up -d` and `alembic upgrade head` has been applied for core tables. Until Developer 2 approves mounting `github_router` and adding the `GitHubConnection` / `RepositoryLink` migration + `SqlAlchemyWorkspaceRepository`, the `/github/*` routes are verified through the automated test suite rather than `app.main`.)*

---

## 5. Testing the GitHub Connection

### A. Automated Unit & Mocked Integration Tests (Safe, No Live Credentials)

From `backend/`:

```bash
python -m pytest -v tests/test_token_crypto.py tests/test_github_integration.py tests/test_developer4_e2e_security.py
```

### B. Live OAuth Verification Flow (Once DB Persistence & `github_router` Are Mounted)

1. Sign in to CodeSpace via Google OAuth to obtain a valid Bearer `access_token`.
2. Call `GET http://localhost:8000/github/connect` with `Authorization: Bearer <access_token>` (storing cookies, e.g., `curl -i -c cookies.txt -H "Authorization: Bearer <token>" http://localhost:8000/github/connect`).
3. Confirm the response returns HTTP `200` with `{"authorization_url": "https://github.com/login/oauth/authorize?..."}` containing your `client_id`, `redirect_uri=http%3A%2F%2Flocalhost%3A8000%2Fgithub%2Fcallback`, `scope=read%3Auser+repo`, `state`, and `code_challenge_method=S256`, plus a `Set-Cookie: github_oauth_state=...; HttpOnly; Path=/github/callback; SameSite=lax`.
4. Open `authorization_url` in your browser (top-level navigation) and approve access on GitHub.
5. Verify GitHub redirects directly to `http://localhost:8000/github/callback?code=...&state=...`, which validates the `github_oauth_state` cookie + server-side PKCE transaction without needing an `Authorization: Bearer` header, encrypts and stores the token, clears `github_oauth_state`, and redirects (`302`) to `http://localhost:5173/dashboard`.
6. Once redirected back to the frontend (after refreshing the SPA Bearer token via `POST /auth/refresh` with `credentials: 'include'` if needed):
   - `GET /github/connection` returns `{"connected": true, "github_login": "...", ...}` without any token fields.
   - `GET /github/repositories` lists repositories accessible to the connected GitHub account.
   - `DELETE /github/connection` returns `{"disconnected": true}`, after which `GET /github/connection` returns `{"connected": false}` and `GET /github/repositories` returns `401`.

---

## 6. Troubleshooting Common OAuth Errors

| Status / Error | Likely Cause | Resolution |
|---|---|---|
| `redirect_uri_mismatch` on GitHub | `GITHUB_REDIRECT_URI` does not match the **Authorization callback URL** registered in GitHub Developer Settings | Make both match character-for-character (check `http` vs `https`, port `:8000` vs `:5173`, trailing slash). |
| `400 GitHub OAuth transaction has already been consumed` | Callback URL/cookie was replayed or declined earlier (`jti` single-use) | Restart OAuth from `GET /github/connect`. |
| `400 Invalid GitHub OAuth PKCE ...` | Server-side PKCE `code_verifier` failed validation against `S256` `code_challenge` | Restart OAuth from `GET /github/connect`. |
| `503 Service Unavailable` on `/github/connect` or `/github/callback` | Missing `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, valid `GITHUB_REDIRECT_URI`, `JWT_SECRET_KEY` (>= 32 chars), or valid `GITHUB_TOKEN_ENCRYPTION_KEY` | Populate all required variables in `backend/.env` and restart the backend. |
| `400 Missing OAuth authorization code or state` | `github_oauth_state` cookie was not sent (blocked by `SameSite`/cookie `path`, or expired after 10 min) or `code`/`state` missing | Ensure `credentials: 'include'` is used on `/github/connect`, `COOKIE_SECURE=false` for local HTTP, and `github_oauth_state` uses `SameSite=Lax` (or `SameSite=None` + `COOKIE_SECURE=true` if frontend/backend are cross-site). |
| `400 Invalid or expired GitHub OAuth state` / `state mismatch` | State JWT expired (`> 10 min`), tampered cookie, or `state` parameter altered | Restart flow from `GET /github/connect`. |
| `400 Redirect URL is not an allowed frontend origin` | `redirect_to` query parameter points outside `FRONTEND_URL` | Pass only relative `/` paths or URLs matching `FRONTEND_URL`. |
| `403 GitHub OAuth state user mismatch` | State JWT `sub` did not match the stored OAuth transaction `user_id` | Restart the flow from `GET /github/connect`. |
| `401 GitHub OAuth token exchange failed` / `bad_verification_code` | Reused or expired GitHub `code` (> 10 min), or mismatched `GITHUB_CLIENT_SECRET` / `redirect_uri` | Verify `GITHUB_CLIENT_SECRET` in `backend/.env` and restart from `GET /github/connect`. |
| `409 This GitHub account is already connected to another CodeSpace user` | Same GitHub account is already linked to a different CodeSpace user (`github_user_id` unique) | Disconnect from the other CodeSpace user first or use a separate GitHub account. |
| `401 GitHub access token is invalid or has been revoked` | User revoked the OAuth app in GitHub settings, or `GITHUB_TOKEN_ENCRYPTION_KEY` changed without rotation | Reconnect via `/github/connect`, or include old key in `GITHUB_TOKEN_ENCRYPTION_KEY="new_key,old_key"` during rotation. |
| `429 GitHub API rate limit exceeded` | GitHub API rate limit reached | Respect the `Retry-After` response header before retrying. |

---

## 7. Production OAuth Application Configuration

**Always register a separate GitHub OAuth App for production** (and staging, if applicable). Never reuse your local `localhost` OAuth App credentials in production because GitHub OAuth Apps only support one callback URL per app.

1. **Create a separate OAuth App** in GitHub Developer Settings:
   - **Application name**: `CodeSpace`
   - **Homepage URL**: `https://<your-production-frontend-domain>` (e.g., `https://app.codespacce.dev`)
   - **Authorization callback URL**: `https://<your-production-api-domain>/github/callback`
2. **Production backend environment variables** (inject via secret manager / deployment environment, never in Git):
   - `GITHUB_CLIENT_ID=<prod-oauth-client-id>`
   - `GITHUB_CLIENT_SECRET=<prod-oauth-client-secret>`
   - `GITHUB_REDIRECT_URI=https://<your-production-api-domain>/github/callback` *(must match GitHub Developer Settings exactly)*
   - `GITHUB_OAUTH_SCOPES=read:user repo`
   - `GITHUB_TOKEN_ENCRYPTION_KEY=<unique-prod-fernet-key>` *(distinct from local/staging keys)*
   - `JWT_SECRET_KEY=<unique-prod-secret-64+-chars>` *(distinct from local/staging keys)*
   - `FRONTEND_URL=https://<your-production-frontend-domain>`
   - `COOKIE_SECURE=true`
   - `COOKIE_SAMESITE=lax` *(set `none` only if frontend and API are on different registrable sites and `COOKIE_SECURE=true`)*
   - `COOKIE_DOMAIN=<optional-shared-parent-domain-if-needed>`
3. **Key rotation**: When rotating `GITHUB_TOKEN_ENCRYPTION_KEY` in production, prepend the new key (`GITHUB_TOKEN_ENCRYPTION_KEY=<new_key>,<old_key>`), re-encrypt stored `GitHubConnection.access_token_encrypted` rows using `TokenCrypto.rotate()`, and only then remove `<old_key>`.
