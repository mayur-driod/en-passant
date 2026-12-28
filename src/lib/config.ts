/**
 * Tuneable product and engine constants live here.
 * Numbers marked (tune) are starting values from the build spec.
 */

export const APP_CONFIG = {
  name: 'En Passant',
  version: '0.1.0',
  tagline: 'Catch what you passed by.',
  description:
    'A free, open-source chess coach that turns your games into plain-English lessons.',
  sampleUserKey: 'sample',
  localUserKey: 'local',
  maxArrows: 3,
} as const;

export const CHESSCOM = {
  baseUrl: 'https://api.chess.com/pub',
  usernamePattern: /^[A-Za-z0-9_-]{1,30}$/,
  retryDelaysMs: [2_000, 4_000, 8_000] as const,
  pageSize: 40,
} as const;

export const ENGINE_CONFIG = {
  scriptPath: '/engine/stockfish-19-lite-single.js',
  name: 'Stockfish 19 Lite (single-threaded WASM)',
  initTimeoutMs: 20_000,
  searchTimeoutMs: 45_000,
} as const;

/**
 * Bump ANALYSIS_CONFIG.version whenever node counts, MultiPV, classification
 * rules, coach scripts or opening data change. Changing the depth setting also
 * changes the derived version, so old analyses are re-run on open.
 */
export const ANALYSIS_CONFIG = {
  version: 1,
  profiles: {
    quick: {
      quick: { multipv: 2, nodes: 100_000 },
      deep: { multipv: 3, nodes: 500_000 },
    },
    standard: {
      quick: { multipv: 2, nodes: 200_000 }, // (tune)
      deep: { multipv: 3, nodes: 1_000_000 }, // (tune)
    },
    deep: {
      quick: { multipv: 2, nodes: 300_000 },
      deep: { multipv: 3, nodes: 1_500_000 },
    },
  },
  /** A position gets the deep pass when the quick-pass loss is at least this. (tune) */
  deepLossThreshold: 5,
  depthOrder: ['quick', 'standard', 'deep'] as const,
} as const;

export type AnalysisDepthSetting = keyof typeof ANALYSIS_CONFIG.profiles;

/** Derived cache version. Stored analyses with another version are re-run. */
export function analysisVersionFor(depth: AnalysisDepthSetting): number {
  const index = ANALYSIS_CONFIG.depthOrder.indexOf(depth);
  return ANALYSIS_CONFIG.version * 10 + index + 1;
}

export const BADGE_CONFIG = {
  missedWinBefore: 80,
  missedWinAfter: 60,
  blunder: 20,
  mistake: 10,
  inaccuracy: 5,
  brilliant: {
    maxLoss: 2,
    minWinAfter: 50,
    secondBestBelow: 95,
    minSacrifice: 2,
  },
  great: {
    minSecondLineGap: 15,
  },
} as const;

export const ACCURACY_CONFIG = {
  factor: 103.1668,
  exponent: -0.04354,
  offset: 3.1669,
  min: 0,
  max: 100,
} as const;

export const COACH_CONFIG = {
  maxTries: 3, // (tune)
  guessTolerance: 2, // win percentage points
  proofPlies: 6,
  maxBubbles: 3,
  maxExplainPlies: 4,
} as const;

export const KEY_MOMENT_CONFIG = {
  minLoss: 10, // (tune)
  maxProblems: 5,
  bestCaughtIt: 1,
  cleanCaughtItLimit: 3,
} as const;

export const HABIT_CONFIG = {
  maxGames: 20,
  minGames: 5,
  minCases: 3,
  top: 3,
  weeklyTargetGames: 5,
} as const;

export const PASSBOOK_CONFIG = {
  /** Days until the next review, indexed by box - 1. */
  intervalsDays: [1, 3, 7, 16, 35] as const, // (tune)
  dailyLimit: 10, // (tune)
  minLoss: 10,
  /** Best move must be at least this many win% points better than second best. */
  minBestGap: 10,
} as const;

export const CLOCK_CONFIG = {
  rushedSeconds: 3, // (tune)
  rushedRemainingRatio: 0.2, // (tune)
  timeTroubleRatio: 0.1, // (tune)
} as const;

export const PIECE_VALUES = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
} as const;

export const UI_CONFIG = {
  libraryPageSize: CHESSCOM.pageSize,
  toastDurationMs: 3_500,
} as const;

export const MOTIF_LABELS: Record<string, string> = {
  mate: 'Missed mate',
  backRank: 'Weak back rank',
  hangingPiece: 'Hanging pieces',
  fork: 'Forks against you',
  pin: 'Pins',
  skewer: 'Skewers',
  discovered: 'Discovered attacks',
  removedDefender: 'Removed defenders',
  trappedPiece: 'Trapped pieces',
  unknown: 'Unclear',
};

export const MOTIF_HABIT_LABELS: Record<string, string> = {
  mate: 'Missing forced mates',
  backRank: 'Leaving the back rank open',
  hangingPiece: 'Leaving pieces hanging',
  fork: 'Walking into forks',
  pin: 'Falling for pins',
  skewer: 'Falling for skewers',
  discovered: 'Missing discovered attacks',
  removedDefender: 'Missing removed defenders',
  trappedPiece: 'Getting pieces trapped',
  unknown: 'Unclear patterns',
};
