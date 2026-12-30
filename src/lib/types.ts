export type Color = 'w' | 'b';

export type Score =
  | { type: 'cp'; value: number }
  | { type: 'mate'; value: number };

export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily' | 'unknown';
export type GameResult = 'win' | 'loss' | 'draw';
export type GameSource = 'chesscom' | 'pgn' | 'sample' | 'online';

export interface PlayerRef {
  name: string;
  rating?: number;
}

export interface Game {
  /** Chess.com game URL, or SHA-256 of a pasted PGN. */
  id: string;
  pgn: string;
  white: PlayerRef;
  black: PlayerRef;
  /** For pasted PGNs, ask the user. */
  userColor: Color;
  result: GameResult;
  timeClass: TimeClass;
  /** "600", "600+5", "1/86400" */
  timeControl: string;
  /** Unix seconds */
  endTime: number;
}

export interface StoredGame extends Game {
  /** Lowercase username, or "local" / "sample". */
  userKey: string;
  opening: string;
  source: GameSource;
  url?: string;
  rated?: boolean;
}

export interface PositionEval {
  /** 0 = start position */
  ply: number;
  fen: string;
  /** UCI, best first. Scores are always White's view. */
  lines: { score: Score; pv: string[] }[];
  nodes: number;
  /** True when this position was re-searched by the deep pass. */
  deep?: boolean;
  /** How many legal moves the position has. Used when a game ends quickly. */
  legalMoves?: number;
}

export type Badge =
  | 'book'
  | 'brilliant'
  | 'great'
  | 'best'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'missedWin';

export type Motif =
  | 'mate'
  | 'backRank'
  | 'hangingPiece'
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'discovered'
  | 'removedDefender'
  | 'trappedPiece'
  | 'unknown';

export type FindingSide = 'passedBy' | 'leftBehind' | 'caughtIt';

export interface Finding {
  motif: Motif;
  side: FindingSide;
  squares: string[];
  pieces: string[];
  /** UCI line that proves it. */
  proof: string[];
}

export interface MoveReview {
  /** 1-based half-move number: move 1 is ply 1. */
  ply: number;
  color: Color;
  uci: string;
  san: string;
  /** All win percentages are from the mover's point of view. */
  winBefore: number;
  winAfter: number;
  loss: number;
  badge: Badge;
  findings: Finding[];
  /** Remaining after the move. */
  clockSeconds?: number;
  spentSeconds?: number;
}

export interface Accuracy {
  w: number;
  b: number;
}

export interface Analysis {
  gameId: string;
  version: number;
  status: 'partial' | 'complete';
  positions: PositionEval[];
  moves: MoveReview[];
  accuracy: Accuracy;
  /** Plies (1-based move numbers) that are key moments, in game order. */
  keyMoments: number[];
  /** Resume information for cancelled analyses. */
  pass?: 'quick' | 'deep';
  deepPlies?: number[];
  /** Positions chosen for the deep pass after the quick pass. */
  deepTargets?: number[];
  createdAt?: number;
  updatedAt?: number;
  /** Unix ms when the complete analysis finished; used for V2 weekly goal eligibility. */
  completedAt?: number;
}

export interface PuzzlesExport {
  version: number;
  puzzles: Puzzle[];
}

export type PuzzleResult = 'correct' | 'wrong' | 'revealed';
export type Box = 1 | 2 | 3 | 4 | 5;

export interface Puzzle {
  id: string;
  userKey: string;
  gameId: string;
  ply: number;
  /** Position before the user's move. */
  fen: string;
  userColor: Color;
  solutionUci: string;
  solutionSan: string;
  playedUci: string;
  playedSan: string;
  loss: number;
  side: 'passedBy' | 'leftBehind';
  motif: Motif;
  /** UCI proof line, starting from proofFen. */
  proof: string[];
  proofFen: string;
  squares: string[];
  pieces: string[];
  /** Bubbles captured when the puzzle was made, so training stays offline and instant. */
  lesson: { what: string; why: string; fix: string };
  box: Box;
  dueAt: number;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  correctCount: number;
  lastResult?: PuzzleResult;
  lastAttemptAt?: number;
  /** Optional post-attempt self-reflection. Separate from engine correctness. */
  confidence?: PuzzleConfidence;
}

export type PuzzleConfidence = 'knew' | 'guessed' | 'learned';

export type Tone = 'gentle' | 'direct' | 'quiet';
export type DepthSetting = 'quick' | 'standard' | 'deep';
export type ThemeSetting = 'dark' | 'light' | 'system';

export type SoundPreset = 'balanced' | 'quiet' | 'off';

export interface AppSettings {
  theme: ThemeSetting;
  tone: Tone;
  thinkFirst: boolean;
  depth: DepthSetting;
  /** Master sound gate. */
  sound: boolean;
  soundPreset: SoundPreset;
  /** Master effects volume, 0–1. */
  soundVolume: number;
  /** Board/game cues volume, 0–1. */
  gameVolume: number;
  /** UI/coach cues volume, 0–1. */
  uiVolume: number;
  reducedSensory: boolean;
  showCoordinates: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  tone: 'gentle',
  thinkFirst: true,
  depth: 'standard',
  sound: true,
  soundPreset: 'balanced',
  soundVolume: 0.7,
  gameVolume: 0.8,
  uiVolume: 0.55,
  reducedSensory: false,
  showCoordinates: true,
};

export type ReplayStatus = 'in_progress' | 'won' | 'lost' | 'abandoned';

export interface ReplayAttempt {
  id: string;
  userKey: string;
  sourceGameId: string;
  sourcePly: number;
  /** Position the challenge starts from (before the user's move). */
  initialFen: string;
  userColor: Color;
  /** Principal variation that proves the position is winning, in UCI. */
  bestLine: string[];
  status: ReplayStatus;
  /** UCI moves played in the practice game, in order. */
  moves: string[];
  elapsedMs: number;
  analysisVersion: number;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  /** One-sentence verified takeaway shown when the attempt ends. */
  takeaway?: string;
}

export interface LessonNote {
  id: string;
  userKey: string;
  gameId: string;
  ply: number;
  fen: string;
  text: string;
  createdAt: number;
  updatedAt: number;
}

export type WeeklyGoalStatus = 'active' | 'completed' | 'dismissed' | 'expired';

export interface WeeklyGoalRecord {
  id: string;
  userKey: string;
  motif: string;
  title: string;
  /** Evidence that justified selecting this goal (verified findings). */
  evidenceWindow: {
    analysedGames: number;
    cases: number;
    affectedGames: number;
  };
  targetGames: number;
  completedGameIds: string[];
  /** Games that contained the habit and therefore did not count as clean. */
  failedGameIds: string[];
  weekStart: number;
  weekEnd: number;
  baselineCleanGames: number;
  baselineWindowGames: number;
  status: WeeklyGoalStatus;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export interface ArchiveRecord {
  /** Full Chess.com API URL. */
  url: string;
  etag?: string;
  lastModified?: string;
  fetchedAt: number;
  /** Mapped and validated games for the user. */
  games: StoredGame[];
  /** Number of raw games skipped (bad PGN, unsupported variant, etc.). */
  skipped: number;
  year: number;
  month: number;
}

export interface ProfileRecord {
  userKey: string;
  username: string;
  displayName?: string;
  avatar?: string;
  url?: string;
  ratings?: Partial<Record<'bullet' | 'blitz' | 'rapid' | 'daily', number>>;
  fetchedAt: number;
}

export interface CachedArchivePayload {
  url: string;
  etag?: string;
  lastModified?: string;
  body: unknown;
}
