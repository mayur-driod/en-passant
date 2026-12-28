import { Chess, type Square } from 'chess.js';
import { sameUci } from '@/lib/analysis/classify';
import { momentKind, type MomentKind } from '@/lib/analysis/moments';
import { uciToSan } from '@/lib/analysis/parseGame';
import type { Finding, Motif, MoveReview, PositionEval, Tone } from '@/lib/types';
import {
  MOTIF_LESSONS,
  fallbackSentence,
  motifSentence,
  pieceName,
  type SentenceContext,
} from './templates';

export type ArrowKind = 'best' | 'played' | 'threat' | 'alternative';

export interface CoachArrow {
  from: string;
  to: string;
  kind: ArrowKind;
}

export interface CoachStep {
  fen: string;
  arrows: CoachArrow[];
  /** At most two sentences. */
  text: string;
}

export interface Hints {
  idea: string;
  piece: string;
  square: string;
}

export interface HintSquares {
  piece?: string;
  target?: string;
}

export interface CoachScript {
  kind: MomentKind;
  title: string;
  meaning: string;
  motif: Motif;
  bestUci: string | null;
  bestSan: string;
  playedSan: string;
  /** ASKING → EXPLAIN. Never more than 3 steps; each step has at most one arrow. */
  steps: CoachStep[];
  hints: Hints;
  hintSquares: HintSquares;
  lesson: string;
}

export interface CoachScriptInput {
  move: MoveReview;
  positions: PositionEval[];
  tone: Tone;
  fenBefore?: string;
}

export const MOMENT_META: Record<MomentKind, { title: string; meaning: string }> = {
  passedBy: { title: 'Passed By', meaning: 'A key moment where you missed a tactic or a win.' },
  leftBehind: { title: 'Left Behind', meaning: 'A key moment where you gave something away.' },
  caughtIt: { title: 'Caught It', meaning: 'A strong move you did find.' },
};

function arrowForUci(uci: string | null | undefined, kind: ArrowKind): CoachArrow | null {
  if (!uci || !/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(uci)) return null;
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), kind };
}

function compact<T>(values: (T | null | undefined)[]): T[] {
  return values.filter((value): value is T => value !== null && value !== undefined);
}

/** Convert up to `maxPlies` UCI moves to SAN. Stops at the first illegal move. */
export function lineToSan(fen: string, line: string[], maxPlies = 5): string[] {
  const result: string[] = [];
  try {
    const chess = new Chess(fen);
    for (const uci of line.slice(0, maxPlies)) {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
      if (!move) break;
      result.push(move.san);
      if (chess.isGameOver()) break;
    }
  } catch {
    // Return whatever was verified before the illegal move.
  }
  return result;
}

const FINDING_PRIORITY: Partial<Record<Motif, number>> = {
  mate: 0,
  backRank: 1,
  fork: 2,
  hangingPiece: 3,
};

/**
 * Prefer the most instructive verified motif when several fired for one move
 * (e.g. a fork that also wins a hanging rook explains better as a fork).
 */
export function pickFinding(findings: Finding[]): Finding | undefined {
  const knownFindings = findings.filter((finding) => finding.motif !== 'unknown');
  if (knownFindings.length === 0) return findings[0];
  return [...knownFindings].sort(
    (a, b) => (FINDING_PRIORITY[a.motif] ?? 9) - (FINDING_PRIORITY[b.motif] ?? 9),
  )[0];
}

function pieceOn(fen: string, square: string | undefined): string | undefined {
  if (!square) return undefined;
  try {
    return new Chess(fen).get(square as Square)?.type;
  } catch {
    return undefined;
  }
}

function buildIdea(kind: MomentKind, left: Finding | undefined, passed: Finding | undefined, caught: Finding | undefined): string {
  let source: Finding | undefined;
  let mode: 'win' | 'avoid' | 'praise' = 'win';
  if (kind === 'caughtIt') {
    source = caught;
    mode = 'praise';
  } else if (passed && passed.motif !== 'unknown') {
    source = passed;
    mode = 'win';
  } else if (left && left.motif !== 'unknown') {
    source = left;
    mode = 'avoid';
  }
  if (!source || source.motif === 'unknown') {
    return kind === 'caughtIt'
      ? 'Look for moves that leave your opponent no strong reply.'
      : 'Look for the move that leaves them no strong reply.';
  }
  if (mode === 'praise') {
    return MOTIF_LESSONS[source.motif];
  }
  if (mode === 'avoid') {
    switch (source.motif) {
      case 'mate':
        return 'There is a mate threat. Look for a move that stops it.';
      case 'backRank':
        return 'Your back rank is under pressure. Give your king room.';
      case 'hangingPiece':
        return 'One of your pieces is under threat. Save it or create a bigger threat.';
      case 'fork':
        return 'Their pieces are looking for a fork. Stop two threats at once.';
      default:
        return 'Look for the move that keeps your position safe.';
    }
  }
  switch (source.motif) {
    case 'mate':
      return 'Look for checks. Is there a way in?';
    case 'backRank':
      return 'Their king is boxed in. Look for a check on the back rank.';
    case 'hangingPiece':
      return 'Look for a free piece you can take.';
    case 'fork':
      return 'Look for a move that attacks two of their pieces at once.';
    default:
      return 'Look for the move that leaves them no strong reply.';
  }
}

/**
 * Turn verified engine facts and detector findings into Pip's script.
 * Text only comes from templates filled with Finding data (or safe fallbacks).
 */
export function buildCoachScript(input: CoachScriptInput): CoachScript {
  const { move, positions, tone } = input;
  const beforePos = positions[move.ply - 1];
  const afterPos = positions[move.ply];
  const fenBefore = beforePos?.fen ?? input.fenBefore ?? '';
  const fenAfter = afterPos?.fen ?? fenBefore;

  const kind = momentKind(move);
  const meta = MOMENT_META[kind];
  const leftFindings = move.findings.filter((finding) => finding.side === 'leftBehind');
  const passedFindings = move.findings.filter((finding) => finding.side === 'passedBy');
  const caughtFindings = move.findings.filter((finding) => finding.side === 'caughtIt');
  const left = pickFinding(leftFindings);
  const passed = pickFinding(passedFindings);
  const caught = pickFinding(caughtFindings);

  const beforePv = beforePos?.lines[0]?.pv ?? [];
  const afterPv = afterPos?.lines[0]?.pv ?? [];
  const bestUci: string | null = kind === 'caughtIt' ? move.uci : beforePv[0] ?? null;
  const hasAlternativeBest = Boolean(bestUci) && !sameUci(bestUci, move.uci);
  const bestSan =
    kind === 'caughtIt'
      ? move.san
      : bestUci
        ? uciToSan(fenBefore, bestUci) ?? move.san
        : move.san;
  const ctx: SentenceContext = { playedSan: move.san, bestSan };
  const playedArrow = arrowForUci(move.uci, 'played');
  const bestArrow = arrowForUci(bestUci, 'best');
  const refFirst = afterPv[0] ?? null;
  const threatArrow = arrowForUci(refFirst, 'threat');
  const refSan = refFirst ? uciToSan(fenAfter, refFirst) ?? refFirst : '';
  const refLineSan = refFirst ? lineToSan(fenAfter, afterPv, 5) : [];
  const finishLine = refLineSan.length > 0 ? `${refLineSan.join(' ')} finishes it.` : 'Watch the reply.';

  const steps: CoachStep[] = [];
  let lessonMotif: Motif = 'unknown';

  if (kind === 'caughtIt') {
    const primary = pickFinding(caughtFindings);
    lessonMotif = primary?.motif ?? 'unknown';
    const hasBackRank = caughtFindings.some((finding) => finding.motif === 'backRank');

    const step1 =
      tone === 'gentle'
        ? move.badge === 'brilliant'
          ? `Brilliant find — ${move.san}. That was the strongest move on the board.`
          : `You found ${move.san}. That was the strongest move on the board.`
        : tone === 'direct'
          ? `${move.san} was the strongest move.`
          : `${move.san}.`;
    steps.push({ fen: fenBefore, arrows: compact([bestArrow]), text: step1 });

    let step2: string;
    if (primary) {
      const sentence = motifSentence(primary, 'caughtIt', ctx) ?? fallbackSentence('caughtIt');
      if (primary.motif === 'mate' && hasBackRank && tone !== 'quiet') {
        step2 = `${sentence} Their own pawns blocked the back rank.`;
      } else {
        step2 = sentence;
      }
    } else {
      step2 = 'There was no stronger move in the position.';
    }
    steps.push({ fen: fenAfter, arrows: compact([threatArrow]), text: step2 });

    const lesson = MOTIF_LESSONS[lessonMotif];
    const step3 = tone === 'gentle' ? `That's the idea. ${lesson}` : lesson;
    steps.push({ fen: fenBefore, arrows: compact([bestArrow]), text: step3 });
  } else if (kind === 'passedBy') {
    const primary = pickFinding(passedFindings);
    lessonMotif = primary?.motif ?? 'unknown';
    const hasBackRank = passedFindings.some((finding) => finding.motif === 'backRank');

    const step1 =
      tone === 'gentle'
        ? `You played ${move.san}, but there was a stronger move.`
        : tone === 'direct'
          ? `${move.san} missed the best move.`
          : `${move.san}. A stronger move existed.`;
    steps.push({
      fen: fenBefore,
      arrows: compact([hasAlternativeBest ? playedArrow : null, hasAlternativeBest ? bestArrow : null]),
      text: step1,
    });

    let step2: string;
    if (primary) {
      const sentence = motifSentence(primary, 'passedBy', ctx);
      if (!sentence) {
        step2 = fallbackSentence('passedBy');
      } else if (primary.motif === 'hangingPiece') {
        step2 = tone === 'quiet' ? sentence : `${sentence} ${bestSan} takes it.`;
      } else if (primary.motif === 'mate' && hasBackRank) {
        step2 = tone === 'quiet' ? sentence : `${sentence} Their own pawns blocked the back rank.`;
      } else if (primary.motif === 'backRank') {
        step2 = tone === 'quiet' ? sentence : `${sentence} The best line starts with ${bestSan}.`;
      } else {
        step2 = sentence;
      }
    } else {
      step2 = tone === 'quiet' ? 'There was a stronger move.' : fallbackSentence('passedBy');
    }
    steps.push({ fen: fenBefore, arrows: compact([hasAlternativeBest ? bestArrow : null]), text: step2 });

    let step3: string;
    if (hasAlternativeBest) {
      if (tone === 'gentle') step3 = `Look for ${bestSan} next time. Follow the green arrow.`;
      else if (tone === 'direct') step3 = `Play ${bestSan}. Follow the green arrow.`;
      else step3 = `${bestSan}. Follow the green arrow.`;
    } else {
      step3 = tone === 'quiet' ? 'There was a stronger move.' : fallbackSentence('passedBy');
    }
    steps.push({ fen: fenBefore, arrows: compact([hasAlternativeBest ? bestArrow : null]), text: step3 });
  } else {
    // leftBehind
    const primary = pickFinding(leftFindings);
    lessonMotif = primary?.motif ?? 'unknown';
    const hasBackRank = leftFindings.some((finding) => finding.motif === 'backRank');

    const step1 =
      tone === 'gentle'
        ? `You played ${move.san}. Let's see what it allows.`
        : tone === 'direct'
          ? `You played ${move.san}.`
          : `${move.san}.`;
    steps.push({ fen: fenBefore, arrows: compact([playedArrow]), text: step1 });

    let step2: string;
    if (primary) {
      const n = Math.max(1, Math.ceil(primary.proof.length / 2));
      switch (primary.motif) {
        case 'mate':
          if (hasBackRank) {
            step2 =
              tone === 'quiet'
                ? `Mate in ${n}.`
                : tone === 'direct'
                  ? `Mate in ${n}. The back rank is boxed in.`
                  : `This allows mate in ${n}. Your own pawns box in your king.`;
          } else {
            step2 =
              tone === 'quiet'
                ? `Mate in ${n}.`
                : tone === 'direct'
                  ? refLineSan.length > 0
                    ? `Mate in ${n}: ${refLineSan.join(' ')}.`
                    : `Mate in ${n}.`
                  : `This allows mate in ${n}. ${finishLine}`;
          }
          break;
        case 'backRank':
          step2 = motifSentence(primary, 'leftBehind', ctx) ?? fallbackSentence('leftBehind');
          break;
        case 'hangingPiece':
          if (tone === 'direct') step2 = `${refSan} wins your ${pieceName(primary.pieces[0])} on ${primary.squares[0]}.`;
          else if (tone === 'quiet') step2 = `${refSan} wins the ${pieceName(primary.pieces[0])}.`;
          else step2 = `${motifSentence(primary, 'leftBehind', ctx)} ${refSan} does it.`;
          break;
        case 'fork':
          if (tone === 'gentle') step2 = motifSentence(primary, 'leftBehind', ctx) ?? fallbackSentence('leftBehind');
          else if (tone === 'direct') {
            step2 = refSan
              ? `${refSan} forks your ${pieceName(primary.pieces[1])} and ${pieceName(primary.pieces[2])}.`
              : motifSentence(primary, 'leftBehind', ctx) ?? fallbackSentence('leftBehind');
          } else step2 = `A fork on your ${pieceName(primary.pieces[1])} and ${pieceName(primary.pieces[2])}.`;
          break;
        default:
          step2 = fallbackSentence('leftBehind');
      }
    } else {
      step2 = tone === 'quiet' ? 'Watch the reply.' : fallbackSentence('leftBehind');
    }
    steps.push({ fen: fenAfter, arrows: compact([threatArrow]), text: step2 });

    let step3: string;
    if (hasAlternativeBest) {
      if (passed && passed.motif !== 'unknown') {
        const sentence = motifSentence(passed, 'passedBy', ctx) ?? fallbackSentence('passedBy');
        if (passed.motif === 'fork') step3 = `${sentence} Follow the green arrow.`;
        else step3 = `${sentence} ${bestSan} was the move.`;
      } else if (tone === 'quiet') {
        step3 = `${bestSan}.`;
      } else if (tone === 'direct') {
        step3 = `Play ${bestSan}. Follow the green arrow.`;
      } else {
        step3 = `The stronger move was ${bestSan}. Follow the green arrow.`;
      }
    } else {
      step3 = tone === 'quiet' ? 'Look for a safer move.' : fallbackSentence('passedBy');
    }
    steps.push({ fen: fenBefore, arrows: compact([hasAlternativeBest ? bestArrow : null]), text: step3 });
  }

  const hintBestUci = kind === 'caughtIt' ? move.uci : bestUci;
  const hintFrom = hintBestUci?.slice(0, 2);
  const hintTo = hintBestUci?.slice(2, 4);
  const hintPieceType = pieceOn(fenBefore, hintFrom);
  const hints: Hints = {
    idea: buildIdea(kind, left, passed, caught),
    piece: hintPieceType
      ? `Look at your ${pieceName(hintPieceType)} on ${hintFrom}.`
      : 'Look at the piece that can improve your position.',
    square: hintTo ? `Aim for the ${hintTo} square.` : 'Look for the best square for that piece.',
  };

  return {
    kind,
    title: meta.title,
    meaning: meta.meaning,
    motif: lessonMotif,
    bestUci,
    bestSan,
    playedSan: move.san,
    steps,
    hints,
    hintSquares: hintFrom && hintTo && hintPieceType ? { piece: hintFrom, target: hintTo } : {},
    lesson: MOTIF_LESSONS[lessonMotif],
  };
}

/** Lessons saved with a Passbook puzzle so training stays instant and offline. */
export function buildPuzzleLesson(script: CoachScript): { what: string; why: string; fix: string } {
  return {
    what: script.steps[0]?.text ?? '',
    why: script.steps[1]?.text ?? '',
    fix: script.steps[2]?.text ?? '',
  };
}
