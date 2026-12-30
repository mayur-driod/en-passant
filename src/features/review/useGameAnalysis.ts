'use client';

/* eslint-disable react-hooks/set-state-in-effect */

import { useCallback, useEffect, useRef, useState } from 'react';
import { analysisVersionFor, type AnalysisDepthSetting } from '@/lib/config';
import { repos } from '@/lib/db';
import { runAnalysis, type AnalysisProgress } from '@/lib/analysis/runner';
import { getEngine } from '@/lib/engine/worker/EngineClient';
import type { Analysis, StoredGame } from '@/lib/types';

export type AnalysisStatus = 'checking' | 'idle' | 'running' | 'paused' | 'complete' | 'error';

export interface GameAnalysisState {
  status: AnalysisStatus;
  analysis: Analysis | null;
  partial: Analysis | null;
  progress: AnalysisProgress | null;
  error: string | null;
  cancelling: boolean;
  version: number;
  /** True when a stored result exists but was made with older rules/depth. */
  outdated: boolean;
  start: (resume?: boolean) => void;
  cancel: () => void;
}

function friendlyError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'The analysis stopped unexpectedly. Try again.';
}

/**
 * Analysis lifecycle for one game: read the cached result first (so a reload
 * never starts the engine), then run/resume the two-pass pipeline on demand.
 */
export function useGameAnalysis(game: StoredGame | null, depth: AnalysisDepthSetting): GameAnalysisState {
  const version = analysisVersionFor(depth);
  const [status, setStatus] = useState<AnalysisStatus>('checking');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [partial, setPartial] = useState<Analysis | null>(null);
  const [progress, setProgress] = useState<AnalysisProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [outdated, setOutdated] = useState(false);

  const controllerRef = useRef<AbortController | null>(null);
  const partialRef = useRef<Analysis | null>(null);
  const gameRef = useRef<StoredGame | null>(game);
  const statusRef = useRef<AnalysisStatus>('checking');
  const runTokenRef = useRef(0);
  useEffect(() => {
    gameRef.current = game;
  }, [game]);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Load cached analysis when the game or rules version changes.
  useEffect(() => {
    if (!game) {
      setStatus('checking');
      return;
    }
    let active = true;
    const token = runTokenRef.current + 1;
    runTokenRef.current = token;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus('checking');
    setAnalysis(null);
    setPartial(null);
    setProgress(null);
    setError(null);
    setOutdated(false);
    setCancelling(false);
    partialRef.current = null;

    (async () => {
      let stored: Analysis | null = null;
      try {
        stored = await repos.getAnalysis(game.id);
      } catch {
        stored = null;
      }
      if (!active || runTokenRef.current !== token) return;
      if (stored && stored.version === version && stored.status === 'complete') {
        setAnalysis(stored);
        setStatus('complete');
        return;
      }
      if (stored && stored.version === version && stored.status === 'partial') {
        partialRef.current = stored;
        setPartial(stored);
        setStatus('paused');
        return;
      }
      if (stored) setOutdated(true);
      setStatus('idle');
    })();

    return () => {
      active = false;
    };
  }, [game, version]);

  // Abort any running search if the component unmounts.
  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  // A finished analysis can arrive from account sync after this page loaded.
  // Adopt it when it beats the current state; never disturb a running search
  // (its own progress saves fire the same event).
  useEffect(() => {
    if (!game) return;
    const onLibraryChanged = () => {
      void (async () => {
        if (statusRef.current === 'running' || statusRef.current === 'complete') return;
        let stored: Analysis | null = null;
        try {
          stored = await repos.getAnalysis(game.id);
        } catch {
          return;
        }
        if (!stored || stored.version !== version) return;
        if (stored.status === 'complete') {
          setAnalysis(stored);
          setStatus('complete');
          setOutdated(false);
        } else if (stored.status === 'partial') {
          partialRef.current = stored;
          setPartial(stored);
          setStatus('paused');
        }
      })();
    };
    window.addEventListener('ep:library-changed', onLibraryChanged);
    return () => window.removeEventListener('ep:library-changed', onLibraryChanged);
  }, [game, version]);

  const start = useCallback(
    (resume = false) => {
      const currentGame = gameRef.current;
      if (!currentGame) return;
      if (controllerRef.current) controllerRef.current.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const token = runTokenRef.current + 1;
      runTokenRef.current = token;
      const previous = resume ? partialRef.current : null;
      setStatus('running');
      setError(null);
      setCancelling(false);
      setProgress(null);
      if (!resume) {
        partialRef.current = null;
        setPartial(null);
      }

      const engine = getEngine();
      void (async () => {
        try {
          const result = await runAnalysis({
            game: currentGame,
            depth,
            engine,
            previous,
            signal: controller.signal,
            onProgress: (next) => {
              if (runTokenRef.current === token) setProgress(next);
            },
            onPartial: (snapshot) => {
              if (runTokenRef.current !== token) return;
              partialRef.current = snapshot;
              setPartial(snapshot);
              void repos.saveAnalysis(snapshot).catch(() => undefined);
            },
          });
          if (runTokenRef.current !== token) return;
          if (result.status === 'complete') {
            await repos.saveAnalysis(result).catch(() => undefined);
            if (runTokenRef.current !== token) return;
            setAnalysis(result);
            setPartial(null);
            partialRef.current = null;
            setProgress(null);
            setStatus('complete');
          } else {
            await repos.saveAnalysis(result).catch(() => undefined);
            if (runTokenRef.current !== token) return;
            partialRef.current = result;
            setPartial(result);
            setStatus('paused');
          }
          setCancelling(false);
        } catch (err) {
          if (runTokenRef.current !== token) return;
          if (controller.signal.aborted) {
            setStatus('paused');
            setCancelling(false);
            return;
          }
          setError(friendlyError(err));
          setStatus('error');
          setCancelling(false);
        } finally {
          if (controllerRef.current === controller) controllerRef.current = null;
        }
      })();
    },
    [depth],
  );

  const cancel = useCallback(() => {
    if (!controllerRef.current) return;
    setCancelling(true);
    controllerRef.current.abort();
  }, []);

  return { status, analysis, partial, progress, error, cancelling, version, outdated, start, cancel };
}
