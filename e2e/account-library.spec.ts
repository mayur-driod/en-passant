import { expect, test } from '@playwright/test';

const unique = () => `${Date.now()}_${Math.floor(Math.random() * 100000)}`;

const SAVED_GAME_PGN = `[Event "Account library"]
[Site "Local"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]
[TimeControl "600"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0`;

async function signUp(page: import('@playwright/test').Page, username: string, email: string, password: string) {
  await page.goto('/login');
  await page.getByTestId('auth-mode-signup').click();
  await page.getByTestId('auth-username').fill(username);
  await page.getByTestId('auth-email').fill(email);
  await page.getByTestId('auth-password').fill(password);
  await page.getByTestId('auth-signup-submit').click();
  await page.waitForURL('**/');
  await expect(page.getByTestId('nav-user')).toContainText(username);
}

async function signIn(page: import('@playwright/test').Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByTestId('auth-identifier').fill(email);
  await page.getByTestId('auth-password').fill(password);
  await page.getByTestId('auth-signin-submit').click();
  await page.waitForURL('**/');
}

test.describe('Account library and home sign-in', () => {
  test('home page shows a prominent, clickable sign-in CTA on desktop and mobile', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('nav-signin')).toBeVisible();
    await expect(page.getByTestId('nav-signin')).toContainText('Sign in');
    await expect(page.getByTestId('home-account-card')).toBeVisible();
    await expect(page.getByTestId('home-signin-cta')).toBeVisible();
    await expect(page.getByTestId('home-signin-cta')).toContainText('Sign in');

    // Still easy to spot and tap at 360px wide.
    await page.setViewportSize({ width: 360, height: 800 });
    await page.reload();
    await expect(page.getByTestId('nav-signin')).toBeVisible();
    await expect(page.getByTestId('nav-signin')).toContainText('Sign in');
    await expect(page.getByTestId('home-signin-cta')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const box = await page.getByTestId('home-signin-cta').boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(120);
    expect(box?.height ?? 0).toBeGreaterThan(36);

    await page.getByTestId('home-signin-cta').click();
    await expect(page).toHaveURL(/\/login\?callbackUrl=%2Faccount/);
    await expect(page.getByRole('heading', { name: 'Sign in to En Passant' })).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test('a signed-in player’s saved game persists to the account and loads in a fresh browser', async ({
    browser,
    baseURL,
  }) => {
    const suffix = unique();
    // Usernames are capped at 24 characters; keep the prefix short.
    const username = `sv_${suffix}`;
    const email = `sv_${suffix}@example.com`;
    const password = 'Password123!';

    const firstContext = await browser.newContext({ baseURL });
    const first = await firstContext.newPage();
    const errors: string[] = [];
    first.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    first.on('pageerror', (error) => errors.push(error.message));

    await signUp(first, username, email, password);

    // Paste and save a game.
    await first.goto('/import');
    await first.locator('#pgn-input').fill(SAVED_GAME_PGN);
    await first.getByRole('button', { name: /Review this game/ }).click();
    await first.waitForURL('**/review/pgn-*');
    await expect(first.getByRole('heading', { name: /Ready when you are/ })).toBeVisible();
    await expect(first.getByText(/Alice vs Bob/).first()).toBeVisible();

    // Wait for account sync to upload the game.
    await expect
      .poll(
        async () => {
          const response = await first.request.get('/api/account/library');
          if (!response.ok()) return -1;
          const body = (await response.json()) as { library?: { games?: unknown[] } };
          return body.library?.games?.length ?? 0;
        },
        { timeout: 20_000 },
      )
      .toBe(1);

    // Account page lists it as synced.
    await first.goto('/account');
    await expect(first.getByTestId('account-game')).toHaveCount(1);
    await expect(first.getByTestId('account-game')).toContainText('vs Bob');
    await expect(first.getByTestId('account-sync-status')).toHaveAttribute('data-status', 'synced');
    await firstContext.close();

    // A completely fresh browser signs in and sees the game from the account.
    const secondContext = await browser.newContext({ baseURL });
    const second = await secondContext.newPage();
    second.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    second.on('pageerror', (error) => errors.push(error.message));

    await signIn(second, email, password);
    await second.goto('/account');
    await expect(second.getByTestId('account-game')).toHaveCount(1, { timeout: 20_000 });
    await expect(second.getByTestId('account-game')).toContainText('vs Bob');

    // The synced game opens in Review and can be analysed later.
    await second.getByTestId('account-game').getByRole('link').click();
    await second.waitForURL('**/review/pgn-*');
    await expect(second.getByRole('heading', { name: /Ready when you are/ })).toBeVisible({ timeout: 20_000 });
    await expect(second.getByText(/Alice vs Bob/).first()).toBeVisible();
    await expect(second.getByRole('button', { name: /Analyse game/ })).toBeVisible();

    expect(errors).toEqual([]);
    await secondContext.close();
  });
});
