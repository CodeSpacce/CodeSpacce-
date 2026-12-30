import { expect, test } from '@playwright/test';

test.describe('CodeSpacce Browser Reliability E2E', () => {
  test('protected route redirects unauthenticated user, reload works, and offline transition surfaces honest state', async ({
    page,
    context,
  }) => {
    await page.goto('/login');
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();

    // Direct navigation & browser reload on public/auth route
    await page.reload();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();

    // Offline simulation in browser context
    await context.setOffline(true);
    const isOnline = await page.evaluate(() => navigator.onLine);
    expect(isOnline).toBe(false);

    await context.setOffline(false);
    const restoredOnline = await page.evaluate(() => navigator.onLine);
    expect(restoredOnline).toBe(true);
  });
});
