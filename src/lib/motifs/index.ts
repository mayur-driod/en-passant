import type { Color, Finding, FindingSide } from '@/lib/types';
import { detectBackRank } from './backRank';
import { detectFork } from './fork';
import { detectHangingPiece } from './hangingPiece';
import { detectMate } from './mate';
import type { DetectorOutput } from './types';

export interface DetectInput {
  fen: string;
  line: string[];
  /** The side the line belongs to: the refuter, or the player making the best move. */
  actorColor: Color;
  side: FindingSide;
}

function runDetector(detector: (fen: string, line: string[], actor: Color, side: FindingSide) => DetectorOutput[], input: DetectInput): Finding[] {
  return detector(input.fen, input.line, input.actorColor, input.side).map((finding) => ({
    motif: finding.motif,
    side: finding.side,
    squares: finding.squares,
    pieces: finding.pieces,
    proof: finding.proof,
  }));
}

/**
 * Run the four MVP detectors on the first 6 plies of a line.
 * Order is stable: mate, backRank, hangingPiece, fork, unknown.
 * A missing explanation is acceptable; a wrong one is not — detectors return
 * nothing when unsure.
 */
export function detectMotifs(input: DetectInput): Finding[] {
  const findings: Finding[] = [];
  findings.push(...runDetector(detectMate, input));
  findings.push(...runDetector(detectBackRank, input));
  findings.push(...runDetector(detectHangingPiece, input));
  findings.push(...runDetector(detectFork, input));
  if (findings.length === 0) {
    findings.push({
      motif: 'unknown',
      side: input.side,
      squares: [],
      pieces: [],
      proof: input.line.slice(0, 1),
    });
  }
  return findings;
}

/** Like detectMotifs, but never adds the unknown fallback. */
export function detectKnownMotifs(input: DetectInput): Finding[] {
  return detectMotifs(input).filter((finding) => finding.motif !== 'unknown');
}

export { detectMate, detectBackRank, detectHangingPiece, detectFork };
export type { DetectorOutput };
