import { ENGINE_CONFIG } from '@/lib/config';
import type { Score } from '@/lib/types';
import { createSearchCollector, parseBestMove, parseInfoLine, type SearchResult, type UciInfo } from '../uci';

export class EngineAbortError extends Error {
  constructor() {
    super('Engine search cancelled');
    this.name = 'AbortError';
  }
}

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineError';
  }
}

export interface AnalyzeOptions {
  multipv: number;
  nodes: number;
  signal?: AbortSignal;
  onInfo?: (info: { depth: number; nodes: number; score: Score; multipv: number }) => void;
}

interface ActiveJob {
  onLine: (line: string) => void;
  finish: () => void;
  fail: (error: Error) => void;
}

/**
 * One Stockfish WASM worker for the whole tab. Jobs run sequentially and each
 * search sends `ucinewgame`, `position fen`, `go nodes N` for repeatable
 * results. Aborting a signal sends `stop` and waits for `bestmove`.
 */
export class EngineClient {
  private worker: Worker | null = null;
  private initPromise: Promise<void> | null = null;
  private initResolve: (() => void) | null = null;
  private initReject: ((error: Error) => void) | null = null;
  private uciOk = false;
  private ready = false;
  private queue: Promise<unknown> = Promise.resolve();
  private active: ActiveJob | null = null;
  private disposed = false;

  /** Create the worker and complete the UCI handshake. Safe to call repeatedly. */
  init(): Promise<void> {
    if (this.ready && this.worker) return Promise.resolve();
    if (this.initPromise) return this.initPromise;
    if (typeof Worker === 'undefined') {
      return Promise.reject(new EngineError('Web Workers are not available in this browser.'));
    }

    this.initPromise = new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        this.failInit(new EngineError('The engine took too long to load. Check your connection and try again.'));
      }, ENGINE_CONFIG.initTimeoutMs);

      this.initResolve = () => {
        window.clearTimeout(timeout);
        this.initResolve = null;
        this.initReject = null;
        resolve();
      };
      this.initReject = (error: Error) => {
        window.clearTimeout(timeout);
        this.initResolve = null;
        this.initReject = null;
        reject(error);
      };
    });

    try {
      this.worker = new Worker(ENGINE_CONFIG.scriptPath);
      this.worker.onmessage = (event: MessageEvent) => this.handleLine(String(event.data ?? ''));
      this.worker.onerror = () => {
        const error = new EngineError('The chess engine failed to load.');
        if (!this.ready) this.failInit(error);
        else this.active?.fail(error);
      };
      this.worker.postMessage('uci');
    } catch {
      this.failInit(new EngineError('The chess engine could not start.'));
    }

    return this.initPromise;
  }

  private failInit(error: Error): void {
    const reject = this.initReject;
    this.initReject?.(error);
    if (!reject) {
      this.initResolve = null;
      this.initReject = null;
    }
    this.initPromise = null;
    this.ready = false;
    this.uciOk = false;
    this.worker?.terminate();
    this.worker = null;
  }

  private handleLine(raw: string): void {
    const line = raw.trim();
    if (!line) return;

    if (line === 'uciok') {
      this.uciOk = true;
      this.worker?.postMessage('isready');
      return;
    }
    if (line === 'readyok' && this.uciOk && !this.ready) {
      this.ready = true;
      this.initResolve?.();
      return;
    }
    this.active?.onLine(line);
  }

  /** Run a search. Result scores are from the side to move's point of view. */
  analyze(fen: string, options: AnalyzeOptions): Promise<SearchResult> {
    if (this.disposed) return Promise.reject(new EngineError('The engine has been shut down.'));
    const run = this.queue.then(
      () => this.runSearch(fen, options),
      () => this.runSearch(fen, options),
    );
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async runSearch(fen: string, options: AnalyzeOptions): Promise<SearchResult> {
    const { signal } = options;
    if (signal?.aborted) throw new EngineAbortError();
    await this.init();
    if (signal?.aborted) throw new EngineAbortError();

    const worker = this.worker;
    if (!worker) throw new EngineError('The chess engine is not available.');
    const collector = createSearchCollector();

    return new Promise<SearchResult>((resolve, reject) => {
      let settled = false;
      let searchTimeout = 0;

      const cleanup = () => {
        window.clearTimeout(searchTimeout);
        signal?.removeEventListener('abort', onAbort);
        this.active = null;
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (signal?.aborted) reject(new EngineAbortError());
        else resolve(collector.result());
      };
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const onAbort = () => {
        worker.postMessage('stop');
      };

      const onLine = (rawLine: string): void => {
        const finishedBefore = collector.isFinished();
        const info: UciInfo | null = collector.feed(rawLine);
        if (info && !finishedBefore) {
          options.onInfo?.({
            depth: info.depth,
            nodes: collector.result().nodes,
            score: info.score,
            multipv: info.multipv,
          });
        }
        if (rawLine.startsWith('bestmove') || parseBestMove(rawLine)) finish();
      };

      this.active = { onLine, finish, fail };
      signal?.addEventListener('abort', onAbort, { once: true });

      searchTimeout = window.setTimeout(() => {
        worker.postMessage('stop');
        window.setTimeout(() => {
          if (!settled) fail(new EngineError('The engine search timed out. Try a shallower depth.'));
        }, 1_500);
      }, ENGINE_CONFIG.searchTimeoutMs);

      // `ucinewgame` resets the hash so repeated searches score the same.
      worker.postMessage(`setoption name MultiPV value ${options.multipv}`);
      worker.postMessage('ucinewgame');
      worker.postMessage(`position fen ${fen}`);
      worker.postMessage(`go nodes ${Math.max(1, Math.round(options.nodes))}`);
    });
  }

  /** Stop whatever is running and let the queue move on. */
  stop(): void {
    if (this.active && this.worker) this.worker.postMessage('stop');
  }

  isSearching(): boolean {
    return this.active !== null;
  }

  dispose(): void {
    this.disposed = true;
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.initPromise = null;
    this.active = null;
  }
}

let engineSingleton: EngineClient | null = null;

/** One worker per browser tab, created lazily on first use. */
export function getEngine(): EngineClient {
  if (!engineSingleton) engineSingleton = new EngineClient();
  return engineSingleton;
}

export { parseInfoLine };
