import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type EnPassantDatabase } from './db';
import { createRepositories } from './repos';
import type { Analysis, ArchiveRecord, Puzzle, StoredGame } from '@/lib/types';

let database: EnPassantDatabase;
let repos: ReturnType<typeof createRepositories>;
let counter = 0;

beforeEach(() => {
  counter += 1;
  database = createDatabase(`en-passant-test-${counter}`);
  repos = createRepositories(database);
});

afterEach(async () => {
  await database.delete();
  database.close();
});

function game(id: string, userKey: string, endTime: number): StoredGame {
  return {
    id,
    pgn: '1. e4 *',
    white: { name: 'a' },
    black: { name: 'b' },
    userColor: 'w',
    result: 'win',
    timeClass: 'blitz',
    timeControl: '300',
    endTime,
    userKey,
    opening: 'Test',
    source: 'chesscom',
  };
}

function analysis(gameId: string, status: Analysis['status'] = 'complete'): Analysis {
  return {
    gameId,
    version: 12,
    status,
    positions: [],
    moves: [],
    accuracy: { w: 50, b: 50 },
    keyMoments: [],
  };
}

function puzzle(id: string, userKey: string, gameId: string, dueAt: number): Puzzle {
  return {
    id,
    userKey,
    gameId,
    ply: 1,
    fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1',
    userColor: 'w',
    solutionUci: 'e1e2',
    solutionSan: 'Ke2',
    playedUci: 'e1d1',
    playedSan: 'Kd1',
    loss: 20,
    side: 'leftBehind',
    motif: 'unknown',
    proof: [],
    proofFen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1',
    squares: [],
    pieces: [],
    lesson: { what: '', why: '', fix: '' },
    box: 1,
    dueAt,
    createdAt: 1,
    updatedAt: 1,
    attempts: 0,
    correctCount: 0,
  };
}

describe('Dexie repositories', () => {
  it('stores settings, games and analyses', async () => {
    expect(await repos.getSetting('missing')).toBeNull();
    await repos.setSetting('app', { theme: 'light' });
    expect(await repos.getSetting('app')).toEqual({ theme: 'light' });

    await repos.putGames([game('g1', 'alice', 100), game('g2', 'alice', 300), game('g3', 'bob', 200)]);
    expect((await repos.getUserGames('alice')).map((g) => g.id)).toEqual(['g2', 'g1']);
    expect((await repos.getUserGames('bob')).map((g) => g.id)).toEqual(['g3']);
    expect(await repos.getGame('g2')).toMatchObject({ id: 'g2', endTime: 300 });
    expect(await repos.getGame('nope')).toBeNull();

    await repos.saveAnalysis(analysis('g1'));
    expect(await repos.getAnalysis('g1')).toMatchObject({ gameId: 'g1', status: 'complete' });
    expect(await repos.getAnalysis('g2')).toBeNull();
    const map = await repos.getAnalysesForGames(['g1', 'g2', 'missing']);
    expect([...map.keys()]).toEqual(['g1']);
  });

  it('caches archives with etag metadata and profiles', async () => {
    const record: ArchiveRecord = {
      url: 'https://api.chess.com/pub/player/alice/games/2026/12',
      etag: '"abc"',
      lastModified: 'Mon',
      fetchedAt: 123,
      games: [game('g1', 'alice', 100)],
      skipped: 2,
      year: 2026,
      month: 12,
    };
    await repos.putArchive(record);
    expect(await repos.getArchive(record.url)).toEqual(record);
    await repos.putProfile({ userKey: 'alice', username: 'Alice', ratings: { blitz: 812 }, fetchedAt: 1 });
    expect(await repos.getProfile('alice')).toMatchObject({ ratings: { blitz: 812 } });
  });

  it('saves, sorts and grades puzzles; deleting a game cascades', async () => {
    await repos.putGames([game('g1', 'alice', 100), game('g2', 'alice', 200)]);
    await repos.saveAnalysis(analysis('g1'));
    await repos.savePuzzles([puzzle('p2', 'alice', 'g1', 500), puzzle('p1', 'alice', 'g1', 100)]);
    await repos.savePuzzle(puzzle('p3', 'bob', 'g2', 50));
    expect((await repos.getPuzzles('alice')).map((p) => p.id)).toEqual(['p1', 'p2']);
    expect((await repos.getPuzzles()).map((p) => p.id)).toEqual(['p3', 'p1', 'p2']);
    expect((await repos.puzzlesForGame('g1')).map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(await repos.getPuzzle('p1')).toMatchObject({ id: 'p1' });

    await repos.deleteGame('g1');
    expect(await repos.getGame('g1')).toBeNull();
    expect(await repos.getAnalysis('g1')).toBeNull();
    expect(await repos.puzzlesForGame('g1')).toEqual([]);
    expect(await repos.getPuzzle('p3')).not.toBeNull();
  });

  it('deletes one user or everything, and exports a snapshot', async () => {
    await repos.putGames([game('g1', 'alice', 100), game('g2', 'bob', 200)]);
    await repos.saveAnalysis(analysis('g1'));
    await repos.savePuzzles([puzzle('p1', 'alice', 'g1', 1), puzzle('p2', 'bob', 'g2', 1)]);
    await repos.putProfile({ userKey: 'alice', username: 'Alice', fetchedAt: 1 });
    await repos.setSetting('app', { theme: 'dark' });

    const snapshot = await repos.exportAll();
    expect(snapshot.games).toHaveLength(2);
    expect(snapshot.analyses).toHaveLength(1);
    expect(snapshot.puzzles).toHaveLength(2);
    expect(snapshot.profiles).toHaveLength(1);
    expect(snapshot.settings).toEqual([{ key: 'app', value: { theme: 'dark' } }]);

    await repos.deleteUserData('alice');
    expect(await repos.getGame('g1')).toBeNull();
    expect(await repos.getAnalysis('g1')).toBeNull();
    expect(await repos.getPuzzles('alice')).toEqual([]);
    expect(await repos.getProfile('alice')).toBeNull();
    expect(await repos.getGame('g2')).not.toBeNull();

    await repos.deleteAll();
    expect(await repos.exportAll()).toMatchObject({ games: [], analyses: [], puzzles: [], profiles: [], settings: [] });
  });
});
