import { expect, test } from '@playwright/test';
import { mockChesscom } from './fixtures';

test.describe('Settings and shell', () => {
  test('includes the Google AdSense account metadata', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('meta[name="google-adsense-account"]')).toHaveAttribute(
      'content',
      'ca-pub-5075115846042751',
    );
  });

  test('theme, Think First and tone persist; export downloads JSON; delete-all clears the browser data', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Make it yours' })).toBeVisible();

    // Light theme applies immediately and survives a reload.
    await page.getByRole('button', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    // Tone + Think First persist too.
    await page.getByRole('button', { name: /^Direct/ }).click();
    await expect(page.getByRole('button', { name: /^Direct/ })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('switch', { name: 'Think First' }).click();
    await expect(page.getByRole('switch', { name: 'Think First' })).toHaveAttribute('aria-checked', 'false');
    await page.reload();
    await expect(page.getByRole('button', { name: /^Direct/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('switch', { name: 'Think First' })).toHaveAttribute('aria-checked', 'false');

    // Export downloads a JSON snapshot.
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export everything as JSON/ }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^en-passant-export-\d{4}-\d{2}-\d{2}\.json$/);

    // Delete everything asks for confirmation first.
    await page.getByRole('button', { name: 'Delete all data' }).click();
    await expect(page.getByRole('heading', { name: 'Delete everything stored in this browser?' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('heading', { name: 'Delete everything stored in this browser?' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Delete all data' }).click();
    await page.getByRole('button', { name: /Yes, delete everything/ }).click();
    await expect(page.getByText('All local data was deleted from this browser.')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test('keyboard shortcut / focus basics and footer legal text', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Catch what you');
    await expect(page.getByRole('contentinfo')).toContainText('Not affiliated with Chess.com');
    await expect(page.getByRole('contentinfo')).toContainText('GPL-3.0-or-later');

    // Invalid username stays on the page with an inline error.
    await page.locator('#hero-username').fill('bad name!');
    await page.getByRole('button', { name: /See my games/ }).click();
    await expect(page.locator('#hero-username-error')).toContainText('Use 1–30 letters');
    expect(page.url()).toMatch(/\/$/);

    // About page documents licence and credits.
    await page.goto('/about');
    await expect(page.getByText('GPL-3.0-or-later').first()).toBeVisible();
    await expect(page.getByText(/Stockfish 19 Lite/).first()).toBeVisible();
    await expect(page.getByRole('contentinfo')).toContainText('Not affiliated with Chess.com');
  });

  test.describe('mobile 360px', () => {
    test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });

    test('core pages have no horizontal overflow and no console errors', async ({ page }) => {
      const consoleErrors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('pageerror', (error) => consoleErrors.push(error.message));
      await mockChesscom(page);

      for (const path of ['/', '/import', '/settings', '/about', '/train', '/login', '/account', '/u/testplayer', '/u/testplayer/insights']) {
        await page.goto(path, { waitUntil: 'networkidle' });
        await page.waitForTimeout(350);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(1);
        // Bottom nav is present on main pages.
        await expect(page.getByRole('navigation', { name: 'Primary' }).last()).toBeVisible();
        if (path === '/u/testplayer') await expect(page.getByText('vs Opponent')).toBeVisible();
      }
      expect(consoleErrors).toEqual([]);
    });
  });
});
