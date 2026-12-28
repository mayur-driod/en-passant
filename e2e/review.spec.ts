import { expect, test, type Page } from '@playwright/test';
import { mockChesscom } from './fixtures';

const KEY_MOMENT_ONE_RESPONSE = 'Not quite. Nxe5 is the problem — try again.';

async function trackWorkers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const OriginalWorker = window.Worker;
    const scope = window as unknown as { __workerCount: number };
    scope.__workerCount = 0;
    window.Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        scope.__workerCount += 1;
      }
    };
  });
}

async function workerCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __workerCount?: number }).__workerCount ?? 0);
}

async function walkToSummary(page: Page): Promise<void> {
  for (let guard = 0; guard < 60; guard += 1) {
    if (await page.getByText("That's the game", { exact: false }).count()) return;
    const next = page.getByRole('button', { name: /^(Next|Next key moment|See summary|Go to summary)$/ }).first();
    if (await next.isVisible().catch(() => false)) {
      await next.click();
      continue;
    }
    const explain = page.getByRole('button', { name: /^(Explain why|See why)$/ }).first();
    if (await explain.isVisible().catch(() => false)) {
      await explain.click();
      continue;
    }
    const showMe = page.getByRole('button', { name: /^Show me$/ }).first();
    if (await showMe.isVisible().catch(() => false)) {
      await showMe.click();
      continue;
    }
    const find = page.getByRole('button', { name: /Find the move|Show me why/ }).first();
    if (await find.isVisible().catch(() => false)) {
      await find.click();
      continue;
    }
    await page.waitForTimeout(150);
  }
  throw new Error('Never reached the summary');
}

test.describe('Review flow', () => {
  test('E1+E2+E3: library → analysis → Think First hides answers → summary; reload uses the cache with zero workers', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));
    await trackWorkers(page);
    await mockChesscom(page);

    // Library shows the newest month from the mocked API.
    await page.goto('/u/testplayer');
    await expect(page.getByText('vs Opponent')).toBeVisible();
    await expect(page.getByText('1 game loaded')).toBeVisible();
    await expect(page.getByText('Blitz 1240')).toBeVisible();

    // Open the newest game: no engine work happens until the player asks for it.
    await page.getByRole('link', { name: /vs Opponent/ }).click();
    await page.waitForURL('**/review/**');
    await expect(page.getByRole('heading', { name: /Ready when you are/ })).toBeVisible();
    expect(await workerCount(page)).toBe(0);

    // Analyse on-device.
    await page.getByRole('button', { name: /Analyse game/ }).click();
    await expect(page.getByText('Start reviewing')).toBeVisible({ timeout: 90_000 });
    expect(await workerCount(page)).toBeGreaterThan(0);

    // E3: a reload reads the cached analysis and never constructs a Worker.
    await page.reload();
    await expect(page.getByText('Start reviewing')).toBeVisible();
    await page.waitForTimeout(300);
    expect(await workerCount(page)).toBe(0);

    // E1: Coach intro lists the key moments before asking anything.
    await expect(page.getByTestId('coach-bubble')).toContainText('I found 3 key moments');
    await expect(page.getByRole('button', { name: /Start reviewing/ })).toBeVisible();
    await page.getByRole('button', { name: /Start reviewing/ }).click();
    await expect(page.getByTestId('coach-bubble')).toContainText('On move 4 you played g6');
    await page.getByRole('button', { name: /Find the move/ }).click();

    // E2: ASKING hides arrows, evaluation bar, graph, accuracy badges and move badges.
    await expect(page.getByTestId('eval-hidden')).toBeVisible();
    await expect(page.getByTestId('eval-bar')).toHaveCount(0);
    await expect(page.getByTestId('eval-bar-horizontal')).toHaveCount(0);
    await expect(page.getByTestId('eval-graph')).toHaveCount(0);
    await expect(page.getByTestId('user-accuracy')).toHaveCount(0);
    await expect(page.getByTestId('board-arrows')).toHaveAttribute('data-arrow-count', '0');
    await expect(page.getByTestId('move-8')).toHaveCount(0);
    await expect(page.getByTestId('move-list')).not.toContainText('Blunder');
    await expect(page.getByTestId('move-list')).toContainText('Badges stay hidden until you answer.');
    await expect(page.getByText('Arrows, evaluation and badges are hidden while you think')).toBeVisible();
    await expect(page.locator('#typed-move')).toBeEnabled();

    // A wrong typed guess plays the refutation and keeps hiding the answers.
    await page.locator('#typed-move').fill('a6');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.getByTestId('coach-bubble')).toContainText(KEY_MOMENT_ONE_RESPONSE, { timeout: 15_000 });
    await expect(page.getByTestId('eval-graph')).toHaveCount(0);
    await expect(page.getByTestId('board-arrows')).toHaveAttribute('data-arrow-count', '0');

    // Hints go idea → piece → square and stay inside the hidden-answer state.
    await page.getByRole('button', { name: /Hint: the idea/ }).click();
    await expect(page.getByTestId('hint-list')).toContainText('1.');
    await page.getByRole('button', { name: /Hint: the piece/ }).click();
    await page.getByRole('button', { name: /Hint: the square/ }).click();
    await expect(page.getByTestId('hint-list')).toContainText('3.');

    // Revealing brings back the eval bar, graph, badges and the single best arrow.
    await page.getByRole('button', { name: /^Show me$/ }).click();
    await expect(page.getByRole('button', { name: /Explain why/ })).toBeVisible();
    await expect(page.getByTestId('eval-graph')).toHaveCount(1);
    await expect(page.getByTestId('eval-bar')).toHaveCount(1);
    await expect(page.getByTestId('board-arrows')).not.toHaveAttribute('data-arrow-count', '0');
    const arrowCount = Number(await page.getByTestId('board-arrows').getAttribute('data-arrow-count'));
    expect(arrowCount).toBeGreaterThanOrEqual(1);
    expect(arrowCount).toBeLessThanOrEqual(3);

    await page.getByRole('button', { name: /Explain why/ }).click();
    await expect(page.getByText('Lesson:')).toBeVisible();
    await expect(page.getByTestId('coach-bubble')).toContainText('You played g6');

    await walkToSummary(page);
    await expect(page.getByText("That's the game", { exact: false })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Key moments' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Replay key moments/ })).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test('E4: the whole coach can be completed with the keyboard and the typed-move input', async ({ page }) => {
    await trackWorkers(page);
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await page.goto('/review/sample-legal-mate');
    await expect(page.getByText('Start reviewing')).toBeVisible({ timeout: 90_000 });

    // Keyboard-only from here: the intro is already showing; focus Start reviewing and press Enter.
    await expect(page.getByTestId('coach-bubble')).toContainText('I found 3 key moments');
    await page.getByRole('button', { name: /Start reviewing/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('coach-bubble')).toContainText('On move 4 you played g6');

    let wrongCycles = 0;
    let guard = 0;
    while (guard < 80) {
      guard += 1;
      if (await page.getByText("That's the game", { exact: false }).count()) break;

      const input = page.locator('#typed-move');
      if ((await input.count()) > 0 && (await input.isEnabled())) {
        // Reach the typed-move field with Tab only.
        let tabs = 0;
        while (tabs < 70) {
          const id = await page.evaluate(() => document.activeElement?.id ?? '');
          if (id === 'typed-move') break;
          await page.keyboard.press('Tab');
          tabs += 1;
        }
        expect(await page.evaluate(() => document.activeElement?.id ?? '')).toBe('typed-move');
        await page.keyboard.type('a6');
        await page.keyboard.press('Enter');
        wrongCycles += 1;
        // Wait for either the reveal (after 3 wrong tries) or the next asking state.
        await page.waitForTimeout(1700);
        continue;
      }

      // No active input: Space advances the script (moment → asking, reveal → explain, explain steps).
      await page.keyboard.press('Space');
      await page.waitForTimeout(350);
    }

    expect(wrongCycles).toBe(6);
    await expect(page.getByText("That's the game", { exact: false })).toBeVisible();
    await expect(page.getByTestId('user-accuracy')).toBeVisible();

    // Keyboard shortcuts in Explore: B toggles the best-move arrow, arrows step through moves.
    await page.getByRole('button', { name: /Explore all moves/ }).click();
    await expect(page.getByText('Move 0 / 7')).toBeVisible();
    await page.keyboard.press('b');
    await expect(page.getByTestId('board-arrows')).toHaveAttribute('data-arrow-count', '1');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText('Move 1 / 7')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByText('Move 0 / 7')).toBeVisible();
    await page.keyboard.press('f');
    await expect(page.getByTestId('board')).toHaveAttribute('data-orientation', 'white');

    expect(consoleErrors).toEqual([]);
  });
});
