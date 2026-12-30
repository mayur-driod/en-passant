import { expect, test } from '@playwright/test';

test.describe('Play Together clock', () => {
  test('clocks stay paused until White makes the first move, then Black starts ticking', async ({ browser }) => {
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

    try {
      await host.goto('/play');
      await host.getByTestId('host-name').fill('ClockHost');
      await host.getByRole('button', { name: '5+0' }).click();
      await host.getByTestId('create-room-submit').click();
      await host.waitForURL('**/play/room/**');
      const roomId = new URL(host.url()).pathname.split('/').filter(Boolean).pop();
      const inviteUrl = await host.evaluate((id) => sessionStorage.getItem(`ep:room-invite:${id}`), roomId!);
      const invite = new URL(inviteUrl!, host.url()).searchParams.get('invite') ?? '';

      await guest.goto(`/play/room/${encodeURIComponent(roomId!)}?invite=${encodeURIComponent(invite)}`);
      await guest.getByTestId('join-name').fill('ClockGuest');
      await guest.getByTestId('join-submit').click();
      await expect(guest.getByTestId('lobby')).toBeVisible();

      await host.getByTestId('ready-button').click();
      await guest.getByTestId('ready-button').click();
      await expect(host.getByTestId('start-button')).toBeEnabled();
      await host.getByTestId('start-button').click();

      // Both clocks wait at full time before White's first move, even as real time passes.
      await expect(host.getByTestId('clock-pending-note')).toBeVisible();
      await expect(host.getByTestId('clock-white')).toContainText('05:00');
      await expect(host.getByTestId('clock-black')).toContainText('05:00');
      await host.waitForTimeout(2000);
      await expect(host.getByTestId('clock-white')).toContainText('05:00');
      await expect(host.getByTestId('clock-black')).toContainText('05:00');
      await expect(host.getByTestId('game-status')).toContainText('Your turn');

      // White's first move starts Black's clock without charging White.
      await host.locator('[data-square="e2"]').click();
      await host.locator('[data-square="e4"]').click();
      await expect(host.getByTestId('move-list')).toContainText('e4');
      await expect(host.getByTestId('clock-pending-note')).toHaveCount(0);
      await expect(host.getByTestId('clock-white')).toContainText('05:00');
      await expect(host.getByTestId('clock-black')).not.toContainText('05:00', { timeout: 10_000 });
      await expect(guest.getByTestId('clock-black')).not.toContainText('05:00', { timeout: 10_000 });
      await expect(host.getByTestId('clock-white')).toContainText('05:00');

      await host.getByTestId('resign-button').click();
      await host.getByTestId('resign-confirm').click();
      await expect(host.getByTestId('postgame')).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
