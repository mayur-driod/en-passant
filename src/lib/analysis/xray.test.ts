import { describe, expect, it } from 'vitest';
import { computeXray } from './xray';

describe('Threat x-ray', () => {
  it('marks undefended user pieces as danger and hanging enemy pieces as good', () => {
    // White pawn e4 attacks the undefended black queen d5; black queen attacks the undefended e4 pawn.
    const xray = computeXray('4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1', 'w');
    expect(xray).toEqual(
      expect.arrayContaining([
        { square: 'e4', piece: 'p', color: 'w', kind: 'danger' },
        { square: 'd5', piece: 'q', color: 'b', kind: 'good' },
      ]),
    );
  });

  it('marks equally attacked and defended pieces as contested', () => {
    // White pawn e4 is attacked by black d5 pawn and defended by white d3 pawn (1 vs 1).
    const xray = computeXray('4k3/8/8/3p4/4P3/3P4/8/4K3 w - - 0 1', 'w');
    const e4 = xray.find((entry) => entry.square === 'e4');
    expect(e4).toMatchObject({ color: 'w', kind: 'contested' });
    // d5 is attacked by e4 and undefended: green from White's view.
    expect(xray.find((entry) => entry.square === 'd5')).toMatchObject({ color: 'b', kind: 'good' });
  });

  it('flips perspective for Black and sorts danger first', () => {
    const xray = computeXray('4k3/8/8/3q4/4P3/8/8/4K3 b - - 0 1', 'b');
    expect(xray.find((entry) => entry.square === 'd5')).toMatchObject({ kind: 'danger', color: 'b' });
    expect(xray.find((entry) => entry.square === 'e4')).toMatchObject({ kind: 'good', color: 'w' });
    const kinds = xray.map((entry) => entry.kind);
    expect(kinds.indexOf('danger')).toBeLessThanOrEqual(kinds.indexOf('good'));
  });

  it('returns an empty list for invalid FENs', () => {
    expect(computeXray('not a fen', 'w')).toEqual([]);
  });
});
