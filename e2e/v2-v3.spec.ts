import { expect, test } from '@playwright/test';
import { mockChesscom } from './fixtures';

test.describe('V2 learning experience', () => {
  test('first-run onboarding, help dialog and sound settings work without console errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await page.goto('/');
    await expect(page.getByTestId('first-run-onboarding')).toBeVisible();
    await expect(page.getByTestId('first-run-onboarding')).toContainText('Import a game');
    await page.getByTestId('first-run-onboarding').getByRole('button', { name: 'Skip for now' }).click();
    await expect(page.getByTestId('first-run-onboarding')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('first-run-onboarding')).toHaveCount(0);

    await page.keyboard.press('?');
    await expect(page.getByRole('heading', { name: 'Help & keyboard shortcuts' })).toBeVisible();
    await expect(page.getByText('F', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Help & keyboard shortcuts' })).toHaveCount(0);

    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Sound' })).toBeVisible();
    await page.getByRole('button', { name: 'Preview move' }).click();
    await page.getByRole('switch', { name: 'Reduced sensory mode' }).click();
    await expect(page.getByRole('switch', { name: 'Reduced sensory mode' })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: 'quiet', exact: true }).click();
    await expect(page.getByRole('button', { name: 'quiet', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(page.getByRole('button', { name: 'quiet', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('switch', { name: 'Reduced sensory mode' })).toHaveAttribute('aria-checked', 'true');
    await page.getByRole('button', { name: 'Reset sound defaults' }).click();

    expect(consoleErrors).toEqual([]);
  });

  test('insights shows the weekly habit empty state for a player without analysed games', async ({ page }) => {
    await mockChesscom(page);
    await page.goto('/u/testplayer/insights');
    await expect(page.getByRole('heading', { name: /Insights unlock after your first review/ })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('shared Play Together room: create, invite, ready, start, play, resign and review together', async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    const errors: string[] = [];
    for (const page of [host, guest]) {
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('pageerror', (error) => errors.push(error.message));
    }

    await host.goto('/play');
    await expect(host.getByRole('heading', { name: /Play a friend/ })).toBeVisible();
    await host.getByTestId('host-name').fill('Alice');
    await host.getByRole('button', { name: 'Untimed' }).click();
    await host.getByTestId('create-room-submit').click();
    await host.waitForURL('**/play/room/**');
    await expect(host.getByTestId('lobby')).toBeVisible();

    const roomId = new URL(host.url()).pathname.split('/').filter(Boolean).pop();
    expect(roomId).toBeTruthy();
    const inviteUrl = await host.evaluate((id) => sessionStorage.getItem(`ep:room-invite:${id}`), roomId!);
    expect(inviteUrl).toBeTruthy();
    expect(inviteUrl).toContain('invite=');
    await expect(host.getByTestId('copy-invite')).toBeVisible();

    // The invite works once for one guest; no account is created.
    await guest.goto(`/play/room/${encodeURIComponent(roomId!)}?invite=${encodeURIComponent(new URL(inviteUrl!, host.url()).searchParams.get('invite') ?? '')}`);
    await expect(guest.getByTestId('join-name')).toBeVisible();
    await guest.getByTestId('join-name').fill('Bob');
    await guest.getByTestId('join-submit').click();
    await expect(guest.getByTestId('lobby')).toBeVisible();
    await expect(host.getByTestId('lobby')).toContainText('Bob');

    await host.getByTestId('ready-button').click();
    await guest.getByTestId('ready-button').click();
    await expect(host.getByTestId('start-button')).toBeEnabled();
    await host.getByTestId('start-button').click();
    await expect(host.getByTestId('game-status')).toContainText('Your turn');

    // Host is White: play 1. e4 through the board UI.
    await host.locator('[data-square="e2"]').click();
    await host.locator('[data-square="e4"]').click();
    await expect(host.getByTestId('move-list')).toContainText('e4');
    await expect(guest.getByTestId('move-list')).toContainText('e4');

    // Guest is Black: reply 1... e5.
    await guest.locator('[data-square="e7"]').click();
    await guest.locator('[data-square="e5"]').click();
    await expect(host.getByTestId('move-list')).toContainText('e5');

    // Resignation requires deliberate confirmation.
    await host.getByTestId('resign-button').click();
    await expect(host.getByRole('heading', { name: 'Resign this game?' })).toBeVisible();
    await host.getByTestId('resign-confirm').click();
    await expect(host.getByTestId('postgame')).toContainText('Resignation');
    await expect(guest.getByTestId('postgame')).toContainText('Resignation');

    // Both open the shared post-game review and see the same game.
    await host.getByTestId('review-together').click();
    await host.waitForURL('**/play/room/**/review?game=**');
    const reviewUrl = host.url();
    await guest.goto(reviewUrl);
    await expect(host.getByTestId('shared-review')).toBeVisible();
    await expect(guest.getByTestId('shared-review')).toBeVisible();
    await expect(host.getByText(/Alice vs Bob/)).toBeVisible();
    await expect(guest.getByText(/Alice vs Bob/)).toBeVisible();

    // Shared cursor follows the navigating player by default.
    await host.getByRole('button', { name: 'Next position' }).click();
    await expect(host.getByTestId('shared-ply')).toContainText('Move 1');
    await expect(guest.getByTestId('shared-ply')).toContainText('Move 1');

    // Shared point/arrow annotations render on the board and sync to both players.
    await host.getByRole('button', { name: 'Point square' }).click();
    await host.locator('[data-square="e4"]').click();
    await expect(host.getByTestId('annotation-list')).toContainText('Square e4');
    await expect(guest.getByTestId('annotation-list')).toContainText('Square e4');

    // Shared temporary note annotation appears for both participants.
    await host.getByTestId('annotation-input').fill('Look at the centre');
    await host.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(host.getByTestId('annotation-list')).toContainText('Look at the centre');
    await expect(guest.getByTestId('annotation-list')).toContainText('Look at the centre');

    // Independent navigation can be toggled; cursor updates stop forcing the other player.
    await guest.getByTestId('follow-toggle').click();
    await expect(guest.getByTestId('follow-toggle')).toContainText('Independent navigation');

    expect(errors).toEqual([]);
    await hostContext.close();
    await guestContext.close();
  });
});
