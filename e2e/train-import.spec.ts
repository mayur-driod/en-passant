import { expect, test, type Page } from '@playwright/test';

const SEED_PUZZLE = {
  id: 'seed-puzzle:7',
  userKey: 'sample',
  gameId: 'seed-game',
  ply: 7,
  fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
  userColor: 'w',
  solutionUci: 'h5f7',
  solutionSan: 'Qxf7#',
  playedUci: 'h5e5',
  playedSan: 'Qxe5+',
  loss: 24,
  side: 'passedBy',
  motif: 'mate',
  proof: ['h5f7'],
  proofFen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
  squares: ['f7'],
  pieces: ['Qh5'],
  lesson: {
    what: 'You had a way to finish the game right here. Qxf7# is checkmate.',
    why: 'The f7 pawn is only defended by the king, and your bishop on c4 covers that square.',
    fix: 'Before you take material, check whether there is a mate in one on the board.',
  },
  box: 1,
  dueAt: Date.now() - 60_000,
  createdAt: Date.now() - 60_000,
  updatedAt: Date.now() - 60_000,
  attempts: 0,
  correctCount: 0,
};

async function seedPuzzle(page: Page): Promise<void> {
  await page.goto('/train');
  await expect(page.getByText('Your Passbook is empty — for now')).toBeVisible();
  await page.evaluate(async (puzzle) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('en-passant');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('puzzles', 'readwrite');
        tx.objectStore('puzzles').put(puzzle);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  }, SEED_PUZZLE);
  await page.reload();
}

test.describe('Import and Passbook training', () => {
  test('pasting a PGN saves the game under a content hash and opens its review', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await page.goto('/import');
    await expect(page.getByRole('button', { name: /Review this game/ })).toBeDisabled();

    // Nonsense shows the friendly "can't read" state instead of crashing.
    await page.locator('#pgn-input').fill('hello, not a chess game');
    await expect(page.getByRole('heading', { name: 'Hmm, not yet' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Review this game/ })).toBeDisabled();

    // Variant PGNs are rejected with an explanation.
    await page.locator('#pgn-input').fill('[Variant "Chess960"]\n[White "A"]\n[Black "B"]\n\n1. e4 e5 *');
    await expect(page.getByText(/Only standard chess is supported/)).toBeVisible();

    // A real game previews and imports.
    await page.getByRole('button', { name: /Use a sample/ }).click();
    await expect(page.getByRole('heading', { name: 'Looks like a game' })).toBeVisible();
    await page.getByRole('button', { name: 'Black', exact: true }).click();
    await page.getByRole('button', { name: /Review this game/ }).click();
    await page.waitForURL('**/review/pgn-*');
    expect(page.url()).toMatch(/\/review\/pgn-[0-9a-f]{64}$/);
    await expect(page.getByRole('heading', { name: /Ready when you are/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Analyse game/ })).toBeVisible();
    await expect(page.getByText(/Philidor Defense/).first()).toBeVisible();

    // The pasted game is registered in the library data so it survives a reload.
    await page.reload();
    await expect(page.getByRole('heading', { name: /Ready when you are/ })).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test('Passbook: a due puzzle can be solved, moves up a box, and stays solved after reload', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await seedPuzzle(page);
    await expect(page.getByText('Passed By').first()).toBeVisible();
    await expect(page.getByText('1 due')).toBeVisible();
    await expect(page.getByText('Puzzle 1 of 1')).toBeVisible();
    await expect(page.getByTestId('train-bubble')).toContainText('Find the stronger continuation you passed by');

    // Hint goes idea → piece without revealing the move arrow.
    await page.getByRole('button', { name: /Hint: the idea/ }).click();
    await expect(page.getByTestId('train-hint')).toContainText('Qxf7#');
    await expect(page.getByTestId('board-arrows')).toHaveAttribute('data-arrow-count', '0');
    await page.getByRole('button', { name: /Hint: the piece/ }).click();
    await expect(page.getByTestId('train-hint')).toContainText('h5');

    // Correct move via UCI typed input.
    await page.locator('#train-typed-move').fill('h5f7');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(page.getByTestId('train-bubble')).toContainText("that's it");
    await expect(page.getByTestId('board-arrows')).toHaveAttribute('data-arrow-count', '2');
    await expect(page.getByText('Next box')).toBeVisible();
    await expect(page.getByText('Lesson', { exact: false }).or(page.getByText('You had a way to finish the game right here', { exact: false })).first()).toBeVisible();

    await page.getByRole('button', { name: /Finish session/ }).click();
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
    await expect(page.getByText('found 1 first try')).toBeVisible();

    // Persisted: box 2 means the puzzle is scheduled 3 days out, so nothing is due.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Nothing due right now' })).toBeVisible();
    await expect(page.getByText('in 3 days')).toBeVisible();
    await expect(page.getByText('mastered')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
