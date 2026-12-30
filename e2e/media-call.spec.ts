import { expect, test } from '@playwright/test';

test.describe('Play Together call panel', () => {
  test('pre-join lobby shows a preview and explicit toggles, honours the room audio preference and fails calmly', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await page.goto('/play');
    await page.getByTestId('host-name').fill('MediaHost');
    await page.getByRole('button', { name: 'Untimed' }).click();
    await page.getByTestId('media-default').selectOption('audio');
    await page.getByTestId('create-room-submit').click();
    await page.waitForURL('**/play/room/**');
    await expect(page.getByTestId('lobby')).toBeVisible();

    // The optional call has a Zoom-style pre-join lobby next to the room lobby.
    const panel = page.getByTestId('media-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('data-state', 'disabled');
    await expect(panel.getByText('Audio-only call')).toBeVisible();
    await expect(panel.getByText('MediaHost')).toBeVisible();
    await expect(page.getByText('Room preference: audio first')).toBeVisible();

    // Devices stay off until they are explicitly turned on.
    await expect(page.getByTestId('media-mic-toggle')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('media-camera-toggle')).toBeDisabled();
    await expect(page.getByTestId('media-camera-toggle')).toHaveAttribute('aria-pressed', 'false');

    // Device pickers live behind the settings disclosure.
    await page.getByRole('button', { name: /Audio & video settings/ }).click();
    await expect(page.getByTestId('media-mic-device')).toBeVisible();
    await expect(page.getByTestId('media-video-device')).toBeVisible();
    await expect(page.getByTestId('media-video-device')).toBeDisabled();
    await expect(page.getByTestId('media-audio-only')).toBeChecked();

    // Joining without a configured media server explains itself; chess is unaffected.
    await page.getByTestId('media-join-button').click();
    await expect(panel).toHaveAttribute('data-state', 'failed');
    await expect(page.getByText('Audio and video are not configured on this server')).toBeVisible();
    await expect(page.getByTestId('media-join-button')).toContainText('Try again');
    await expect(page.getByTestId('lobby')).toBeVisible();
    await expect(page.getByTestId('ready-button')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test('video-first rooms keep the camera toggle available and the join flow survives the game starting', async ({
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

    try {
      await host.goto('/play');
      await host.getByTestId('host-name').fill('VideoHost');
      await host.getByRole('button', { name: 'Untimed' }).click();
      await host.getByTestId('media-default').selectOption('video');
      await host.getByTestId('create-room-submit').click();
      await host.waitForURL('**/play/room/**');
      const roomId = new URL(host.url()).pathname.split('/').filter(Boolean).pop();
      const inviteUrl = await host.evaluate((id) => sessionStorage.getItem(`ep:room-invite:${id}`), roomId!);
      const invite = new URL(inviteUrl!, host.url()).searchParams.get('invite') ?? '';

      await guest.goto(`/play/room/${encodeURIComponent(roomId!)}?invite=${encodeURIComponent(invite)}`);
      await guest.getByTestId('join-name').fill('VideoGuest');
      await guest.getByTestId('join-submit').click();
      await expect(guest.getByTestId('lobby')).toBeVisible();

      // Video-first rooms suggest the camera but still leave it off by default.
      const panel = host.getByTestId('media-panel');
      await expect(panel).toBeVisible();
      await expect(panel.getByText('Camera is off')).toBeVisible();
      await expect(host.getByText('Room preference: video first')).toBeVisible();
      await expect(host.getByTestId('media-camera-toggle')).toBeEnabled();
      await expect(host.getByTestId('media-camera-toggle')).toHaveAttribute('aria-pressed', 'false');

      // Both players are ready; the host starts and the pre-join lobby is still
      // there beside the live board (the call is optional and independent).
      await host.getByTestId('ready-button').click();
      await guest.getByTestId('ready-button').click();
      await host.getByTestId('start-button').click();
      await expect(host.getByTestId('game-status')).toBeVisible();
      await expect(host.getByTestId('media-panel')).toBeVisible();
      await expect(host.getByTestId('media-panel')).toHaveAttribute('data-state', 'disabled');
      await expect(host.getByTestId('media-mic-toggle')).toBeVisible();
      await expect(host.getByTestId('media-join-button')).toBeVisible();

      expect(errors).toEqual([]);
    } finally {
      await hostContext.close();
      await guestContext.close();
    }
  });
});
