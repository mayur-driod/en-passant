import { describe, expect, it } from 'vitest';
import { buildCoachScript, lineToSan } from './script';
import { countSentences, fallbackSentence, motifSentence, PIECE_NAMES } from './templates';
import { detectMotifs } from '@/lib/motifs';
import { applyUci } from '@/lib/analysis/parseGame';
import type { Finding, MoveReview, PositionEval, Score } from '@/lib/types';

const cp = (value: number): Score => ({ type: 'cp', value });

function pos(ply: number, fen: string, lines: { score: Score; pv: string[] }[]): PositionEval {
  return { ply, fen, lines, nodes: 1 };
}

function review(partial: Partial<MoveReview> & Pick<MoveReview, 'ply' | 'uci' | 'san'>): MoveReview {
  return {
    color: 'w',
    winBefore: 50,
    winAfter: 50,
    loss: 0,
    badge: 'blunder',
    findings: [],
    ...partial,
  };
}

const T2_FEN = '4k3/8/5p2/8/8/5N2/8/4K3 w - - 0 1';

describe('coach templates', () => {
  const ctx = { playedSan: 'Ng5', bestSan: 'Nd4' };

  it('builds verified sentences for each MVP motif and side', () => {
    const hanging: Finding = { motif: 'hangingPiece', side: 'leftBehind', squares: ['g5'], pieces: ['n'], proof: ['f6g5'] };
    expect(motifSentence(hanging, 'leftBehind', ctx)).toBe('Your knight on g5 can be taken.');
    expect(motifSentence({ ...hanging, side: 'passedBy' }, 'passedBy', ctx)).toBe('Their knight on g5 was free.');
    expect(motifSentence({ ...hanging, side: 'caughtIt' }, 'caughtIt', ctx)).toBe('You took the free knight on g5.');

    const fork: Finding = { motif: 'fork', side: 'leftBehind', squares: ['c7', 'e8', 'a8'], pieces: ['n', 'k', 'r'], proof: ['d5c7', 'e8d8', 'c7a8'] };
    expect(motifSentence(fork, 'leftBehind', ctx)).toBe('Ng5 lets their knight fork your king and rook.');
    expect(motifSentence({ ...fork, side: 'passedBy' }, 'passedBy', ctx)).toBe('Nd4 would have forked their king and rook.');
    expect(motifSentence({ ...fork, side: 'caughtIt' }, 'caughtIt', ctx)).toBe('Ng5 forks their king and rook.');

    const mate: Finding = { motif: 'mate', side: 'leftBehind', squares: ['g8'], pieces: ['r'], proof: ['d8d1'] };
    expect(motifSentence(mate, 'leftBehind', ctx)).toBe('This allows mate in 1.');
    expect(motifSentence(mate, 'passedBy', ctx)).toBe('You had mate in 1.');
    expect(motifSentence(mate, 'caughtIt', ctx)).toBe('You found mate in 1.');
    expect(motifSentence({ ...mate, proof: ['a', 'b', 'c', 'd', 'e'] }, 'leftBehind', ctx)).toBe('This allows mate in 3.');

    const backRank: Finding = { motif: 'backRank', side: 'leftBehind', squares: ['g8'], pieces: ['r'], proof: ['d8d1'] };
    expect(motifSentence(backRank, 'leftBehind', ctx)).toBe('Your king has no way off the back rank.');
    expect(motifSentence(backRank, 'passedBy', ctx)).toBe('Their king was stuck on the back rank.');
    expect(motifSentence(backRank, 'caughtIt', ctx)).toBe('Their king had no way off the back rank.');
  });

  it('refuses to build a specific sentence when evidence is missing', () => {
    expect(motifSentence(undefined, 'leftBehind', ctx)).toBeNull();
    expect(motifSentence({ motif: 'hangingPiece', side: 'leftBehind', squares: [], pieces: ['n'], proof: [] }, 'leftBehind', ctx)).toBeNull();
    expect(motifSentence({ motif: 'fork', side: 'leftBehind', squares: ['c7'], pieces: ['n'], proof: [] }, 'leftBehind', ctx)).toBeNull();
    expect(motifSentence({ motif: 'unknown', side: 'leftBehind', squares: [], pieces: [], proof: [] }, 'leftBehind', ctx)).toBeNull();
    expect(fallbackSentence('leftBehind')).not.toMatch(/fork|mate|knight|rook|bishop|queen|pawn/);
    expect(fallbackSentence('passedBy')).not.toMatch(/fork|mate|knight|rook|bishop|queen|pawn/);
    expect(Object.keys(PIECE_NAMES).sort()).toEqual(['b', 'k', 'n', 'p', 'q', 'r']);
  });

  it('counts sentences', () => {
    expect(countSentences('One. Two.')).toBe(2);
    expect(countSentences('One')).toBe(1);
    expect(countSentences('')).toBe(0);
  });
});

describe('coach script', () => {
  it('Left Behind (T2): 3 bubbles, max one arrow each, two sentences max, verified text', () => {
    const after = applyUci(T2_FEN, 'f3g5')!;
    const findings = detectMotifs({ fen: after.fen, line: ['f6g5'], actorColor: 'b', side: 'leftBehind' });
    const move = review({ ply: 1, uci: 'f3g5', san: 'Ng5', loss: 34, findings });
    const positions = [
      pos(0, T2_FEN, [{ score: cp(120), pv: ['f3d4'] }, { score: cp(-400), pv: ['f3g5'] }]),
      pos(1, after.fen, [{ score: cp(-500), pv: ['f6g5'] }, { score: cp(-520), pv: ['e8d8'] }]),
    ];
    const script = buildCoachScript({ move, positions, tone: 'gentle' });
    expect(script.kind).toBe('leftBehind');
    expect(script.title).toBe('Left Behind');
    expect(script.bestSan).toBe('Nd4');
    expect(script.bestUci).toBe('f3d4');
    expect(script.steps).toHaveLength(3);
    for (const step of script.steps) {
      expect(step.arrows.length).toBeLessThanOrEqual(1);
      expect(countSentences(step.text)).toBeLessThanOrEqual(2);
    }
    expect(script.steps[0].arrows).toEqual([{ from: 'f3', to: 'g5', kind: 'played' }]);
    expect(script.steps[1].arrows).toEqual([{ from: 'f6', to: 'g5', kind: 'threat' }]);
    expect(script.steps[1].text).toBe('Your knight on g5 can be taken. fxg5 does it.');
    expect(script.steps[2].arrows).toEqual([{ from: 'f3', to: 'd4', kind: 'best' }]);
    expect(script.steps[2].text).toContain('Nd4');
    expect(script.lesson).toBe('Scan for free pieces before you calculate.');
    expect(script.hints.idea).toMatch(/under threat/i);
    expect(script.hints.piece).toBe('Look at your knight on f3.');
    expect(script.hints.square).toBe('Aim for the d4 square.');
    expect(script.hintSquares).toEqual({ piece: 'f3', target: 'd4' });
  });

  it('uses quiet tone with terse single sentences and no fluff', () => {
    const after = applyUci(T2_FEN, 'f3g5')!;
    const findings = detectMotifs({ fen: after.fen, line: ['f6g5'], actorColor: 'b', side: 'leftBehind' });
    const move = review({ ply: 1, uci: 'f3g5', san: 'Ng5', loss: 34, findings });
    const positions = [
      pos(0, T2_FEN, [{ score: cp(120), pv: ['f3d4'] }]),
      pos(1, after.fen, [{ score: cp(-500), pv: ['f6g5'] }]),
    ];
    const script = buildCoachScript({ move, positions, tone: 'quiet' });
    for (const step of script.steps) expect(countSentences(step.text)).toBe(1);
    expect(script.steps[0].text).toBe('Ng5.');
  });

  it('Passed By (fork): shows played and best arrows in the contrast step, then best move', () => {
    const fen = 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1';
    const after = applyUci(fen, 'd5b4')!;
    const bestLine = ['d5c7', 'e8d8', 'c7a8'];
    const findings = detectMotifs({ fen, line: bestLine, actorColor: 'w', side: 'passedBy' });
    expect(findings.some((finding) => finding.motif === 'fork')).toBe(true);
    const move = review({ ply: 1, uci: 'd5b4', san: 'Nb4', badge: 'missedWin', loss: 30, findings });
    const positions = [
      pos(0, fen, [{ score: cp(500), pv: bestLine }, { score: cp(-100), pv: ['d5b4'] }]),
      pos(1, after.fen, [{ score: cp(-100), pv: ['e8d8'] }]),
    ];
    const script = buildCoachScript({ move, positions, tone: 'gentle' });
    expect(script.kind).toBe('passedBy');
    expect(script.bestSan).toBe('Nc7+');
    expect(script.steps).toHaveLength(3);
    // Contrast step shows what was played and what was best, never more than 3 arrows.
    expect(script.steps[0].arrows).toEqual(
      expect.arrayContaining([
        { from: 'd5', to: 'b4', kind: 'played' },
        { from: 'd5', to: 'c7', kind: 'best' },
      ]),
    );
    expect(script.steps[0].arrows.length).toBeLessThanOrEqual(3);
    expect(script.steps[1].arrows).toEqual([{ from: 'd5', to: 'c7', kind: 'best' }]);
    expect(script.steps[2].arrows).toEqual([{ from: 'd5', to: 'c7', kind: 'best' }]);
    for (const step of script.steps) expect(countSentences(step.text)).toBeLessThanOrEqual(2);
    expect(script.steps[1].text).toContain('Nc7+ would have forked their king and rook.');
    expect(script.hints.idea).toMatch(/two of their pieces/i);
    expect(script.hints.piece).toBe('Look at your knight on d5.');
    expect(script.hints.square).toBe('Aim for the c7 square.');
  });

  it('Caught It (T4): praises the move, mentions back rank, no asking-phase content', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
    const after = applyUci(fen, 'd1d8')!;
    const findings = detectMotifs({ fen, line: ['d1d8'], actorColor: 'w', side: 'caughtIt' });
    const move = review({ ply: 1, uci: 'd1d8', san: 'Rd8#', badge: 'best', loss: 0, findings });
    const positions = [
      pos(0, fen, [{ score: { type: 'mate', value: 1 }, pv: ['d1d8'] }]),
      pos(1, after.fen, [{ score: { type: 'mate', value: -1 }, pv: [] }]),
    ];
    const script = buildCoachScript({ move, positions, tone: 'gentle' });
    expect(script.kind).toBe('caughtIt');
    expect(script.steps).toHaveLength(3);
    expect(script.steps[0].arrows).toEqual([{ from: 'd1', to: 'd8', kind: 'best' }]);
    expect(script.steps[0].text).toContain('Rd8#');
    expect(script.steps[1].text).toContain('You found mate in 1.');
    expect(script.steps[1].text).toContain('back rank');
    expect(countSentences(script.steps[1].text)).toBe(2);
    expect(script.lesson).toBe('Look for checks that cover every escape square.');
    for (const step of script.steps) expect(step.arrows.length).toBeLessThanOrEqual(1);
  });

  it('falls back to safe text when no detector fired', () => {
    const fen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    const after = applyUci(fen, 'e2e3')!;
    const move = review({ ply: 1, uci: 'e2e3', san: 'e3', badge: 'mistake', loss: 12, findings: [] });
    const positions = [
      pos(0, fen, [{ score: cp(0), pv: ['e2e4'] }]),
      pos(1, after.fen, [{ score: cp(-150), pv: ['e8d7'] }]),
    ];
    const script = buildCoachScript({ move, positions, tone: 'direct' });
    expect(script.kind).toBe('leftBehind');
    for (const step of script.steps) expect(countSentences(step.text)).toBeLessThanOrEqual(2);
    expect(script.steps[1].text).not.toMatch(/fork|back rank|knight|bishop/);
    expect(script.hints.idea).toBe('Look for the move that leaves them no strong reply.');
  });

  it('lineToSan converts legal plies and stops at an illegal move', () => {
    expect(lineToSan('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', ['d5c7', 'e8d8', 'c7a8'], 5)).toEqual(['Nc7+', 'Kd8', 'Nxa8']);
    expect(lineToSan('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', ['d5c7', 'zzzz'], 5)).toEqual(['Nc7+']);
  });
});
