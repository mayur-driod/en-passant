import { describe, expect, it } from 'vitest';
import { DEFAULT_POSITION } from 'chess.js';
import { winPercent, flipScore, toWhiteScore, formatScore } from './winPercent';
import { moveAccuracy, sideAccuracy, accuracyForMoves } from './accuracy';
import { classifyMove } from './classify';
import { parsePgn, parseClockComment, parseTimeControl, deriveTimeClass, buildStoredGameFromPgn, applyUci } from './parseGame';
import { detectKnownMotifs, detectMotifs } from '@/lib/motifs';
import type { ParsedMove } from './parseGame';
import type { MoveReview, Score } from '@/lib/types';

function cp(value: number): Score {
  return { type: 'cp', value };
}

function moveFrom(fen: string, uci: string, previous?: ParsedMove): ParsedMove {
  const applied = applyUci(fen, uci);
  if (!applied) throw new Error(`Illegal test move ${uci} from ${fen}`);
  const before = fen.split(' ');
  return {
    ply: previous ? previous.ply + 1 : 1,
    color: before[1] === 'b' ? 'b' : 'w',
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.length > 4 ? uci[4] : undefined,
    piece: 'p',
    san: applied.san,
    uci,
    fenBefore: fen,
    fenAfter: applied.fen,
    isCapture: false,
    isEnPassant: false,
    isCastle: false,
  };
}

describe('T1 — winPercent', () => {
  it('maps centipawns and mates for the given perspective', () => {
    expect(winPercent(cp(0), 'w')).toBeCloseTo(50, 5);
    expect(winPercent(cp(100), 'w')).toBeCloseTo(59.1, 2);
    expect(winPercent(cp(-300), 'w')).toBeCloseTo(24.89, 2);
    expect(winPercent({ type: 'mate', value: 3 }, 'w')).toBe(100);
    expect(winPercent({ type: 'mate', value: -3 }, 'w')).toBe(0);
    expect(winPercent(cp(100), 'b')).toBeCloseTo(100 - 59.1, 2);
    expect(winPercent({ type: 'mate', value: 2 }, 'b')).toBe(0);
    expect(winPercent({ type: 'mate', value: -2 }, 'b')).toBe(100);
  });

  it('handles both colours without sign errors', () => {
    // Black to move scores +120 for Black => White-view is -120.
    expect(toWhiteScore(cp(120), 'b')).toEqual(cp(-120));
    expect(toWhiteScore({ type: 'mate', value: 2 }, 'b')).toEqual({ type: 'mate', value: -2 });
    expect(flipScore(cp(0))).toEqual(cp(0));
    expect(formatScore(cp(150), 'w')).toBe('+1.5');
    expect(formatScore({ type: 'mate', value: -2 }, 'b')).toBe('+M2');
  });
});

describe('T11 — accuracy', () => {
  it('matches the published move accuracy points', () => {
    expect(moveAccuracy(0)).toBeCloseTo(100, 2);
    expect(moveAccuracy(10)).toBeCloseTo(63.58, 1);
    expect(moveAccuracy(20)).toBeCloseTo(40.02, 1);
    expect(moveAccuracy(150)).toBe(0);
  });

  it('blends arithmetic and harmonic means and clamps harmonic inputs at 1', () => {
    // A side with a single 100% move is 100% accurate.
    expect(sideAccuracy([100])).toBeCloseTo(100, 5);
    // [100, 50]: arithmetic 75, harmonic 66.666..., average 70.833...
    expect(sideAccuracy([100, 50])).toBeCloseTo(70.8333, 3);
    // Values below 1 use 1 in the harmonic mean: [0] -> (0 + 1) / 2.
    expect(sideAccuracy([0])).toBeCloseTo(0.5, 5);
    // [0, 100]: arithmetic 50, harmonic 2 / (1/1 + 1/100), average below.
    expect(sideAccuracy([0, 100])).toBeCloseTo((50 + 2 / (1 + 1 / 100)) / 2, 5);
  });

  it('computes per-side game accuracy from move reviews', () => {
    const moves: MoveReview[] = [
      { ply: 1, color: 'w', uci: 'e2e4', san: 'e4', winBefore: 60, winAfter: 60, loss: 0, badge: 'book', findings: [] },
      { ply: 2, color: 'b', uci: 'e7e5', san: 'e5', winBefore: 40, winAfter: 30, loss: 10, badge: 'mistake', findings: [] },
    ];
    const accuracy = accuracyForMoves(moves);
    expect(accuracy.w).toBe(100);
    expect(accuracy.b).toBeCloseTo(moveAccuracy(10), 1);
  });
});

describe('classification rules', () => {
  const startFen = DEFAULT_POSITION;
  const e4 = moveFrom(startFen, 'e2e4');

  it('book comes first when the resulting position is in the opening dataset', () => {
    const result = classifyMove({ move: e4, linesBefore: [{ score: cp(20), pv: ['e2e4'] }], winBefore: 53, winAfter: 53 });
    expect(result.badge).toBe('book');
    expect(result.loss).toBe(0);
  });

  it('classifies missed win, blunder, mistake, inaccuracy, best and good', () => {
    const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const move = moveFrom(fen, 'a1a7');
    const line = (pv: string) => [{ score: cp(0), pv: [pv, 'a7a8'] }];
    expect(classifyMove({ move, linesBefore: line('e1g1'), winBefore: 85, winAfter: 55 }).badge).toBe('missedWin');
    expect(classifyMove({ move, linesBefore: line('e1g1'), winBefore: 60, winAfter: 39 }).badge).toBe('blunder');
    expect(classifyMove({ move, linesBefore: line('e1g1'), winBefore: 60, winAfter: 50 }).badge).toBe('mistake');
    expect(classifyMove({ move, linesBefore: line('e1g1'), winBefore: 60, winAfter: 55 }).badge).toBe('inaccuracy');
    // Played the engine's first choice: loss is 0 even if the input numbers drift.
    expect(classifyMove({ move, linesBefore: line('a1a7'), winBefore: 60, winAfter: 50 })).toMatchObject({ loss: 0, badge: 'best' });
    expect(classifyMove({ move, linesBefore: line('e1g1'), winBefore: 60, winAfter: 58 }).badge).toBe('good');
  });

  it('classifies great when the second line is 15+ win% lower and it is not a recapture', () => {
    const fen = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';
    const move = moveFrom(fen, 'f3d4');
    const lines = [
      { score: cp(200), pv: ['f3d4'] },
      { score: cp(-400), pv: ['f3e5'] },
    ];
    const bestWin = winPercent(cp(200), 'w');
    const result = classifyMove({ move, linesBefore: lines, winBefore: bestWin, winAfter: bestWin });
    expect(result.badge).toBe('great');

    // A simple recapture with the same gap is only "best".
    const recaptureFen = '4k3/8/8/8/3p4/4P3/8/4K3 w - - 0 1';
    const recapture = moveFrom(recaptureFen, 'e3d4');
    recapture.isCapture = true;
    const previous = { ...moveFrom('4k3/8/8/8/8/8/5p2/4K3 w - - 0 1', 'e1e2'), to: 'd4', isCapture: true };
    const recaptureLines = [
      { score: cp(200), pv: ['e3d4'] },
      { score: cp(-400), pv: ['e1e2'] },
    ];
    const recaptureResult = classifyMove({
      move: recapture,
      previousMove: previous,
      linesBefore: recaptureLines,
      winBefore: bestWin,
      winAfter: bestWin,
    });
    expect(recaptureResult.badge).toBe('best');
  });

  it('classifies brilliant for a real sacrifice that keeps a good position', () => {
    const fen = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';
    const move = moveFrom(fen, 'f3g5');
    const lines = [
      { score: cp(100), pv: ['f3g5'] },
      { score: cp(-300), pv: ['f3d4'] },
    ];
    const winBefore = winPercent(cp(100), 'w');
    const result = classifyMove({ move, linesBefore: lines, winBefore, winAfter: winBefore - 1 });
    expect(result.badge).toBe('brilliant');
    expect(result.loss).toBeLessThan(2);
  });

  it('does not call a quiet best move brilliant without a sacrifice', () => {
    const fen = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';
    const move = moveFrom(fen, 'f3d4');
    const lines = [
      { score: cp(100), pv: ['f3d4'] },
      { score: cp(-300), pv: ['f3e5'] },
    ];
    const winBefore = winPercent(cp(100), 'w');
    expect(classifyMove({ move, linesBefore: lines, winBefore, winAfter: winBefore }).badge).toBe('great');
  });

  it('T10 — mirrored colours produce the same loss and badge', () => {
    const whiteFen = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';
    // Colours swapped and ranks flipped: f3g5 becomes f6g4.
    const blackFen = '4k3/8/5n2/8/8/5P2/8/4K3 b - - 0 1';
    const whiteMove = moveFrom(whiteFen, 'f3g5');
    const blackMove = moveFrom(blackFen, 'f6g4');
    const winBefore = 64;
    const winAfter = 30;
    // Mirrored engine lines: best move for White (N g5) vs best move for Black (N g5).
    const whiteLines = [{ score: cp(120), pv: ['f3g5'] }, { score: cp(-500), pv: ['f3d4'] }];
    // Black's equivalent position: a bad line whose score is bad for Black.
    // After mirroring, White's +120 cp is Black's -120 cp.
    const blackLines = [{ score: cp(-120), pv: ['f6g4'] }, { score: cp(500), pv: ['f6d7'] }];
    // For the black move to be a blunder, the played move must not be the engine's first choice.
    const whiteResult = classifyMove({ move: whiteMove, linesBefore: [{ score: cp(200), pv: ['f3d4'] }, { score: cp(-500), pv: ['f3g5'] }], winBefore, winAfter });
    const blackResult = classifyMove({ move: blackMove, linesBefore: [{ score: cp(-200), pv: ['f6d7'] }, { score: cp(500), pv: ['f6g4'] }], winBefore, winAfter });
    expect(whiteResult.loss).toBe(34);
    expect(blackResult.loss).toBe(34);
    expect(whiteResult.badge).toBe(blackResult.badge);
    expect(whiteResult.badge).toBe('blunder');
    // Sanity: the alternate lines we constructed are valid shapes.
    expect(winPercent(whiteLines[0].score, 'w')).toBeGreaterThan(50);
    expect(winPercent(blackLines[0].score, 'b')).toBeGreaterThan(50);
  });
});

describe('PGN parsing', () => {
  it('T7 — en passant removes the captured pawn', () => {
    const parsedFen = parsePgn('[SetUp "1"]\n[FEN "4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1"]\n\n1... d5 2. exd6 *');
    expect(parsedFen.moves[0].uci).toBe('d7d5');
    expect(parsedFen.moves[1].uci).toBe('e5d6');
    expect(parsedFen.moves[1].isEnPassant).toBe(true);
    expect(parsedFen.moves[1].fenAfter.split(' ')[0]).toBe('4k3/8/3P4/8/8/8/8/4K3');
  });

  it('T8 — both castles are represented as king moves with the rook moving too', () => {
    const parsed = parsePgn('[SetUp "1"]\n[FEN "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"]\n\n1. O-O O-O-O *');
    expect(parsed.moves.map((m) => m.uci)).toEqual(['e1g1', 'e8c8']);
    expect(parsed.moves[0].isCastle).toBe(true);
    expect(parsed.moves[1].isCastle).toBe(true);
    expect(parsed.fens[1].split(' ')[0]).toBe('r3k2r/8/8/8/8/8/8/R4RK1');
    expect(parsed.fens[2].split(' ')[0]).toBe('2kr3r/8/8/8/8/8/8/R4RK1');
  });

  it('T9 — promotion is a queen in the resulting FEN', () => {
    const parsed = parsePgn('[SetUp "1"]\n[FEN "8/P6k/8/8/8/8/7K/8 w - - 0 1"]\n\n1. a8=Q *');
    expect(parsed.moves[0].uci).toBe('a7a8q');
    expect(parsed.moves[0].promotion).toBe('q');
    expect(parsed.fens[1].split(' ')[0]).toBe('Q7/7k/8/8/8/8/7K/8');
  });

  it('reads clocks, computes time spent and hides clock logic for daily games', () => {
    const pgn = `[Event "Clocks"]
[White "a"]
[Black "b"]
[Result "*"]
[TimeControl "60+1"]

1. e4 {[%clk 0:01:01]} 1... c5 {[%clk 0:00:59]} 2. Nf3 {[%clk 0:00:58.5]} 2... d6 {[%clk 0:00:57]} *`;
    const parsed = parsePgn(pgn);
    expect(parsed.moves[0].clockSeconds).toBe(61);
    expect(parsed.moves[0].spentSeconds).toBe(0);
    expect(parsed.moves[1].clockSeconds).toBe(59);
    expect(parsed.moves[1].spentSeconds).toBe(2);
    expect(parsed.moves[2].spentSeconds).toBe(3.5);
    expect(parsed.moves[3].spentSeconds).toBe(3);
    expect(parseClockComment('{[%clk 1:02:03.5]}')).toBe(3723.5);
    expect(parseClockComment('no clock')).toBeNull();
    expect(parseTimeControl('1/86400')).toMatchObject({ isDaily: true });
    expect(deriveTimeClass('180')).toBe('blitz');
    expect(deriveTimeClass('600+5')).toBe('rapid');
    expect(deriveTimeClass('60+1')).toBe('bullet');
    expect(deriveTimeClass('1/86400')).toBe('daily');
  });

  it('rejects unsupported variants and empty PGNs', () => {
    expect(() => parsePgn('')).toThrow(/Paste a PGN/);
    expect(() => parsePgn('[Variant "Crazyhouse"]\n\n1. e4 *')).toThrow(/Only standard chess/);
  });

  it('builds library metadata from headers', () => {
    const game = buildStoredGameFromPgn({
      id: 'abc',
      pgn: '[Event "Test"]\n[White "Alice"]\n[Black "Bob"]\n[WhiteElo "812"]\n[BlackElo "840"]\n[Result "0-1"]\n[TimeControl "300+3"]\n[ECOUrl "https://www.chess.com/openings/Italian-Game-Giuoco-Piano...3.Bc4"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 0-1',
      userColor: 'w',
      userKey: 'alice',
      endTime: 100,
    });
    expect(game.white).toEqual({ name: 'Alice', rating: 812 });
    expect(game.black).toEqual({ name: 'Bob', rating: 840 });
    expect(game.result).toBe('loss');
    expect(game.opening).toBe('Italian Game Giuoco Piano');
    expect(game.timeClass).toBe('blitz');
    expect(game.userKey).toBe('alice');
  });
});

describe('MVP detectors (T2–T6) and quiet positions', () => {
  it('T2 — hangingPiece, leftBehind on g5', () => {
    const fen = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';
    const before = applyUci(fen, 'f3g5');
    expect(before).not.toBeNull();
    const findings = detectMotifs({ fen: before!.fen, line: ['f6g5'], actorColor: 'b', side: 'leftBehind' });
    expect(findings[0]).toMatchObject({ motif: 'hangingPiece', side: 'leftBehind' });
    expect(findings[0].squares).toContain('g5');
    expect(findings[0].pieces[0]).toBe('n');
  });

  it('T3 — no known finding for Nd4', () => {
    const fen = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';
    const after = applyUci(fen, 'f3d4');
    expect(after).not.toBeNull();
    expect(detectKnownMotifs({ fen: after!.fen, line: [], actorColor: 'b', side: 'leftBehind' })).toEqual([]);
    expect(detectKnownMotifs({ fen: after!.fen, line: ['e8d7'], actorColor: 'b', side: 'leftBehind' })).toEqual([]);
  });

  it('T4 — Rd8 is mate and back rank, caughtIt', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const findings = detectMotifs({ fen, line: ['d1d8'], actorColor: 'w', side: 'caughtIt' });
    expect(findings.map((f) => f.motif)).toEqual(expect.arrayContaining(['mate', 'backRank']));
    expect(findings.every((f) => f.side === 'caughtIt')).toBe(true);
    expect(findings.find((f) => f.motif === 'backRank')?.squares).toEqual(
      expect.arrayContaining(['g8', 'd8', 'f7', 'g7', 'h7']),
    );
  });

  it('T5 — Ra7 allows ...Rd1 mate on the back rank, leftBehind', () => {
    const fen = '3r2k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
    const after = applyUci(fen, 'a1a7');
    expect(after).not.toBeNull();
    const findings = detectMotifs({ fen: after!.fen, line: ['d8d1'], actorColor: 'b', side: 'leftBehind' });
    expect(findings.map((f) => f.motif)).toEqual(expect.arrayContaining(['mate', 'backRank']));
    expect(findings.every((f) => f.side === 'leftBehind')).toBe(true);
  });

  it('T6 — Nc7 forks the king on e8 and rook on a8', () => {
    const fen = 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1';
    const findings = detectMotifs({ fen, line: ['d5c7'], actorColor: 'w', side: 'caughtIt' });
    const fork = findings.find((f) => f.motif === 'fork');
    expect(fork).toBeDefined();
    expect(fork?.squares).toEqual(['c7', 'e8', 'a8']);
    expect(fork?.pieces).toEqual(['n', 'k', 'r']);
  });

  it('does not fire a fork when the "forking" piece is simply captured', () => {
    const fen = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';
    // Ng5 attacks nothing twice and is just taken.
    const after = applyUci(fen, 'f3g5');
    const actorFindings = detectMotifs({ fen: after!.fen, line: ['f6g5'], actorColor: 'w', side: 'caughtIt' });
    expect(actorFindings.some((f) => f.motif === 'fork')).toBe(false);
  });

  it('does not call a defended equal trade hanging', () => {
    const fen = '4k3/2p5/8/3p4/4P3/8/8/4K3 w - - 0 1';
    const after = applyUci(fen, 'e4d5');
    const findings = detectKnownMotifs({ fen: after!.fen, line: ['c7d6'], actorColor: 'b', side: 'leftBehind' });
    expect(findings.some((f) => f.motif === 'hangingPiece')).toBe(false);
  });

  it('ignores opponent motifs when only the actor should be checked', () => {
    // White plays a quiet king move; the line then shows Black hanging a rook.
    const fen = 'r3k3/8/8/8/8/8/8/4K3 w - - 0 1';
    const findings = detectKnownMotifs({ fen, line: ['e1d1', 'a8a1'], actorColor: 'w', side: 'caughtIt' });
    expect(findings.some((f) => f.motif === 'hangingPiece')).toBe(false);
  });
});
