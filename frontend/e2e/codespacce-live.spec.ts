import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { resolveBackendPython } from './backendPython.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BACKEND_DIR = path.join(REPO_ROOT, 'backend');
const BACKEND_PYTHON = resolveBackendPython(BACKEND_DIR);

const E2E_EMAIL = `e2e.playwright.${Date.now()}@codespacce.test`;
const E2E_PASSWORD = 'PlaywrightPass123!';
const E2E_INITIAL_NAME = 'E2E Runner';
const E2E_GITHUB = 'e2e-octocat';

function runBackendDbHelper(mode: 'create' | 'cleanup') {
  const script =
    mode === 'create'
      ? `
from sqlalchemy import select
from app.database import SessionLocal
from app.models.user import User
from app.services.security import hash_password

with SessionLocal() as db:
    existing = db.scalar(select(User).where(User.email == "${E2E_EMAIL}"))
    if existing:
        db.delete(existing)
        db.commit()
    user = User(
        name="${E2E_INITIAL_NAME}",
        email="${E2E_EMAIL}",
        auth_provider="email",
        email_verified=True,
        password_hash=hash_password("${E2E_PASSWORD}"),
        github="${E2E_GITHUB}",
    )
    db.add(user)
    db.commit()
`
      : `
from sqlalchemy import select
from app.database import SessionLocal
from app.models.user import User

with SessionLocal() as db:
    existing = db.scalar(select(User).where(User.email == "${E2E_EMAIL}"))
    if existing:
        db.delete(existing)
        db.commit()
`;

  execFileSync(BACKEND_PYTHON, ['-c', script], {
    cwd: BACKEND_DIR,
    stdio: 'pipe',
  });
}

test.describe('CodeSpacce Live Full-Stack E2E', () => {
  test.beforeAll(() => {
    runBackendDbHelper('create');
  });

  test.afterAll(() => {
    runBackendDbHelper('cleanup');
  });

  test('auth, profile PATCH /auth/me, dashboard search, GitHub modal, AI assistant, compiler sandbox, and activity/achievements', async ({
    page,
  }) => {
    // 1. Login with real Postgres-backed credentials
    await page.goto('/login');
    await page.locator('input[name="email"]').fill(E2E_EMAIL);
    await page.locator('input[name="password"]').fill(E2E_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();

    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText(/Your Projects/i)).toBeVisible();

    // 2. Profile Setup -> live PATCH /auth/me persistence
    await page.goto('/profile-setup');
    const nameInput = page.locator('input[name="fullName"]');
    await nameInput.fill('E2E Updated User');
    await page.getByRole('button', { name: /Save Profile/i }).click();
    await expect(page.getByText(/persisted to your CodeSpacce account/i)).toBeVisible();

    // 3. Back to Dashboard -> Create project + test GitHub modal + open Workspace
    await page.goto('/dashboard');
    await page.getByRole('button', { name: 'GitHub', exact: true }).click();
    await expect(page.getByText('GitHub Account Not Connected')).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).first().click();

    await page.getByRole('banner').getByRole('button', { name: 'New Project' }).click();
    await page.locator('input[name="projectName"]').fill('Playwright Sandbox Project');
    await page.getByRole('button', { name: /Create Project/i }).click();

    await expect(page.getByText('Playwright Sandbox Project').first()).toBeVisible();
    await page.getByRole('button', { name: 'Open', exact: true }).first().click();

    await expect(page).toHaveURL(/\/workspace\?project=\d+/);

    // 4. Workspace GitHub modal
    await page.getByRole('button', { name: 'GitHub Integration' }).click();
    await expect(page.getByText('GitHub Account Not Connected')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();

    // 5. AI Assistant live /assistant/chat endpoint (no UI-only placeholder)
    await page.getByRole('button', { name: 'Open AI Assistant' }).click();
    await expect(page.getByText(/Connected to backend \/assistant\/chat/i)).toBeVisible();
    await page.getByRole('button', { name: 'Debug code' }).click();
    await expect(page.getByText(/Static analysis for/i)).toBeVisible();

    // 6. Real Docker Python execution via Backend :8000 -> Compiler :8001
    await page.getByRole('button', { name: /Run/i }).first().click();
    await expect(page.getByText(/Accepted|Executed|Hello/i).first()).toBeVisible({ timeout: 25_000 });

    // 7. Live /activity and /achievements backed by GET /activity and GET /achievements
    await page.goto('/activity');
    await expect(page.getByText(/Created project Playwright Sandbox Project/i)).toBeVisible();

    await page.goto('/achievements');
    await expect(page.getByText(/First Workspace/i)).toBeVisible();
  });
});
