import { expect, test } from '@playwright/test';
import { mockChesscom } from './fixtures';

test.describe('Library', () => {
  test('loads the newest month, filters games, and loads older months one at a time', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    await mockChesscom(page);

    await page.goto('/u/testplayer');
    await expect(page.getByRole('heading', { name: 'testplayer' })).toBeVisible();
    await expect(page.getByText('vs Opponent')).toBeVisible();
    await expect(page.getByText('1 game loaded')).toBeVisible();
    // Older months are not fetched until asked.
    await expect(page.getByRole('button', { name: /Load older — November 2026/ })).toBeVisible();

    // Filter the loaded month by result.
    await page.getByLabel('Filter by result').selectOption('win');
    await expect(page.getByText('No games match these filters')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).first().click();
    await expect(page.getByText('vs Opponent')).toBeVisible();

    // Load one older month; the list merges and sorts newest first.
    await page.getByRole('button', { name: /Load older — November 2026/ }).click();
    await expect(page.getByText('vs Rival')).toHaveCount(2);
    await expect(page.getByText('3 games loaded')).toBeVisible();
    await expect(page.getByText('All 2 months loaded')).toBeVisible();
    await expect(page.getByRole('link', { name: /vs Opponent/ })).toBeVisible();

    // Colour + time class + opening filters read from the URL.
    await page.getByLabel('Filter by colour').selectOption('w');
    await page.getByLabel('Filter by time class').selectOption('rapid');
    await expect(page.getByText('Showing 1 of 3 loaded games')).toBeVisible();
    await expect(page.getByText('vs Rival')).toHaveCount(1);
    await expect(page).toHaveURL(/color=w/);
    await expect(page).toHaveURL(/timeClass=rapid/);

    // Reload keeps filters from the URL and shows cached games instantly.
    await page.reload();
    await expect(page.getByText('Showing 1 of 3 loaded games')).toBeVisible();
    await expect(page.getByText('vs Rival')).toHaveCount(1);

    expect(consoleErrors).toEqual([]);
  });

  test('unknown player: 404 shows a clear message and keeps the typed name', async ({ page }) => {
    await page.route('**/api/chesscom/**', (route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not found' }) }),
    );
    await page.goto('/u/nobody_here');
    await expect(page.getByRole('heading', { name: 'No Chess.com player by that name.' })).toBeVisible();
    await expect(page.getByLabel('Chess.com username')).toHaveValue('nobody_here');
    await expect(page.getByRole('link', { name: /Paste a PGN instead/ })).toBeVisible();
  });

  test('rate limit shows a waiting message and then recovers on retry', async ({ page }) => {
    await mockChesscom(page, { rateLimitOnce: true });
    await page.goto('/u/testplayer');
    await expect(page.getByText('Chess.com is busy')).toBeVisible();
    await expect(page.getByText(/Waiting \d+s before retry 1 of 3/)).toBeVisible();
    // The retry succeeds after the configured delay.
    await expect(page.getByText('vs Opponent')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Chess.com is busy')).toHaveCount(0);
  });
});
