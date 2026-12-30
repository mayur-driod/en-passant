import 'fake-indexeddb/auto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  accountLibraryDeleteResponseSchema,
  accountLibraryResponseSchema,
  emptyAccountLibrary,
  mergeAccountLibraries,
  type AccountLibrarySnapshot,
} from '@/lib/account/library';
import { createDatabase, type EnPassantDatabase } from '@/lib/db/db';
import { createRepositories } from '@/lib/db/repos';
import { JsonAccountLibraryStore } from '@/server/account/store';
import type { Analysis, LessonNote, StoredGame } from '@/lib/types';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'ep-library-'));
}

function game(id: string, userKey = 'alice', endTime = 100): StoredGame {
  return {
    id,
    pgn: `[Event "Test"]\n\n1. e4 e5 *`,
    white: { name: 'Alice' },
    black: { name: 'Bob' },
    userColor: 'w',
    result: 'win',
    timeClass: 'blitz',
    timeControl: '300',
    endTime,
    userKey,
    opening: 'Open game',
    source: 'chesscom',
  };
}

function analysis(gameId: string, status: Analysis['status'] = 'complete'): Analysis {
  return {
    gameId,
    version: 1,
    status,
    positions: [],
    moves: [],
    accuracy: { w: 80, b: 70 },
    keyMoments: [],
  };
}

function note(id: string, userKey = 'alice'): LessonNote {
  return {
    id,
    userKey,
    gameId: 'g1',
    ply: 1,
    fen: 'start',
    text: 'note',
    createdAt: 1,
    updatedAt: 1,
  };
}

function snapshot(patch: Partial<AccountLibrarySnapshot> = {}): AccountLibrarySnapshot {
  return { ...emptyAccountLibrary(), ...patch };
}

describe('JsonAccountLibraryStore', () => {
  it('returns an empty library for unknown users and merges per user', () => {
    let now = 1000;
    const store = new JsonAccountLibraryStore({ now: () => now });
    expect(store.get('alice')).toEqual({ library: emptyAccountLibrary(), syncedAt: 0 });

    const first = store.merge('alice', { library: snapshot({ games: [game('g1')] }) });
    expect(first.syncedAt).toBe(1000);
    expect(first.library.games).toHaveLength(1);

    now = 2000;
    const second = store.merge('alice', {
      library: snapshot({ games: [game('g2')], analyses: [analysis('g2')] }),
    });
    expect(second.library.games.map((entry) => entry.id).sort()).toEqual(['g1', 'g2']);
    expect(accountLibraryResponseSchema.parse(second)).toBeTruthy();

    // Another account is isolated.
    expect(store.get('bob').library.games).toHaveLength(0);
    store.merge('bob', { library: snapshot({ games: [game('bob-game', 'bob')] }) });
    expect(store.get('alice').library.games.map((entry) => entry.id).sort()).toEqual(['g1', 'g2']);
    expect(store.get('bob').library.games.map((entry) => entry.id)).toEqual(['bob-game']);
  });

  it('keeps the union when an older/stale client merges', () => {
    const store = new JsonAccountLibraryStore({ now: () => 500 });
    store.merge('alice', { library: snapshot({ analyses: [analysis('g1', 'complete')] }) });
    const result = store.merge('alice', { library: snapshot({ analyses: [analysis('g1', 'partial')] }) });
    expect(result.library.analyses[0]?.status).toBe('complete');
  });

  it('rejects invalid snapshots without touching stored data', () => {
    const store = new JsonAccountLibraryStore();
    store.merge('alice', { library: snapshot({ games: [game('g1')] }) });
    expect(() => store.merge('alice', { library: { schemaVersion: 1, games: 'nope' } })).toThrow();
    expect(store.get('alice').library.games).toHaveLength(1);
  });

  it('persists to disk with a restart-safe JSON file', () => {
    const dir = tempDir();
    const file = join(dir, 'libraries.json');
    try {
      const first = new JsonAccountLibraryStore({ dataFile: file, now: () => 42 });
      first.merge('alice', { library: snapshot({ games: [game('g1')], notes: [note('n1')] }) });
      const raw = JSON.parse(readFileSync(file, 'utf8')) as { libraries: Record<string, unknown> };
      expect(raw.libraries.alice).toBeTruthy();

      const second = new JsonAccountLibraryStore({ dataFile: file });
      expect(second.get('alice').library.games[0]?.id).toBe('g1');
      expect(second.get('alice').library.notes[0]?.id).toBe('n1');
      expect(second.get('alice').syncedAt).toBe(42);

      second.delete('alice');
      expect(new JsonAccountLibraryStore({ dataFile: file }).get('alice').library.games).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes a game with its derived rows', () => {
    const store = new JsonAccountLibraryStore({ now: () => 10 });
    store.merge('alice', {
      library: snapshot({
        games: [game('g1'), game('g2')],
        analyses: [analysis('g1'), analysis('g2')],
        notes: [note('n1'), { ...note('n2'), gameId: 'g2' }],
        puzzles: [],
      }),
    });
    const result = store.removeGame('alice', 'g1');
    expect(result.deleted).toBe(true);
    expect(result.entry.library.games.map((entry) => entry.id)).toEqual(['g2']);
    expect(result.entry.library.analyses.map((entry) => entry.gameId)).toEqual(['g2']);
    expect(result.entry.library.notes.map((entry) => entry.id)).toEqual(['n2']);

    expect(store.removeGame('alice', 'missing').deleted).toBe(false);
    expect(store.removeGame('nobody', 'g1').deleted).toBe(false);
  });

  it('removes one note and one player profile key', () => {
    const store = new JsonAccountLibraryStore({ now: () => 10 });
    store.merge('alice', {
      library: snapshot({
        games: [game('g1', 'alice'), game('bob-game', 'bob')],
        analyses: [analysis('g1'), analysis('bob-game')],
        notes: [note('n1'), note('n2')],
      }),
    });
    expect(store.removeNote('alice', 'n1').entry.library.notes.map((entry) => entry.id)).toEqual(['n2']);
    expect(store.removeNote('alice', 'n1').deleted).toBe(false);

    const removed = store.removeUserData('alice', 'alice');
    expect(removed.deleted).toBe(true);
    expect(removed.entry.library.games.map((entry) => entry.id)).toEqual(['bob-game']);
    expect(removed.entry.library.analyses.map((entry) => entry.gameId)).toEqual(['bob-game']);
    expect(removed.entry.library.notes).toHaveLength(0);
  });

  it('validates delete responses used by the client', () => {
    const store = new JsonAccountLibraryStore();
    const parsed = accountLibraryDeleteResponseSchema.parse({
      ok: true,
      deleted: true,
      library: emptyAccountLibrary(),
      syncedAt: 0,
    });
    expect(parsed.library.games).toHaveLength(0);
    expect(JSON.stringify(store.serializedSnapshot())).toContain('libraries');
  });
});

describe('repository account library import', () => {
  let database: EnPassantDatabase;
  let repos: ReturnType<typeof createRepositories>;
  let counter = 0;

  beforeEach(() => {
    counter += 1;
    database = createDatabase(`ep-account-library-${counter}`);
    repos = createRepositories(database);
  });

  afterEach(async () => {
    await database.delete();
    database.close();
  });

  it('exports all synced tables and imports as a non-destructive union', async () => {
    await repos.putGames([game('g1', 'alice', 100)]);
    await repos.saveAnalysis(analysis('g1', 'complete'));
    await repos.saveNote(note('n1'));

    const remote = snapshot({
      games: [game('g2', 'alice', 200)],
      analyses: [analysis('g1', 'partial')],
      notes: [note('n2'), { ...note('n1'), text: 'stale remote copy', updatedAt: 0 }],
    });
    expect(mergeAccountLibraries(await repos.exportLibrary(), remote).games).toHaveLength(2);

    await repos.importLibrary(remote);

    const exported = await repos.exportLibrary();
    expect(exported.games.map((entry) => entry.id).sort()).toEqual(['g1', 'g2']);
    expect(exported.analyses.find((entry) => entry.gameId === 'g1')?.status).toBe('complete');
    expect(exported.notes.find((entry) => entry.id === 'n1')?.text).toBe('note');
    expect(exported.notes.find((entry) => entry.id === 'n2')?.text).toBe('note');
  });
});
