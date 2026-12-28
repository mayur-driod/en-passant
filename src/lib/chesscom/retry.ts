import { CHESSCOM } from '@/lib/config';

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface RetryOptions {
  /** Delay before each retry. Defaults to 2s, 4s, 8s. */
  delaysMs?: readonly number[];
  signal?: AbortSignal;
  onRetry?: (delayMs: number, attempt: number, retryAfterSeconds?: number) => void;
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Parse a Retry-After header (seconds) into milliseconds. */
export function parseRetryAfter(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

/**
 * Run `task` and retry only when the caller signals "rate limited" (429).
 * Uses exponential 2s/4s/8s waits by default. The final error is rethrown.
 */
export async function retryOnRateLimit<T>(
  task: (attempt: number) => Promise<T>,
  isRateLimited: (error: unknown) => boolean,
  options: RetryOptions = {},
): Promise<T> {
  const delays = options.delaysMs ?? CHESSCOM.retryDelaysMs;
  const wait = options.sleepImpl ?? sleep;
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      return await task(attempt);
    } catch (error) {
      lastError = error;
      if (!isRateLimited(error) || attempt === delays.length) throw error;
      const delayMs = delays[attempt];
      options.onRetry?.(delayMs, attempt + 1);
      await wait(delayMs, options.signal);
    }
  }
  throw lastError;
}
