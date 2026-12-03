import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VoiceEngine } from './engine';
import type { VoiceOptions, VoiceState } from './types';

export interface VoiceHandlers {
  /** Final text of one completed user turn. */
  onTranscript(text: string): void;
  onInterim?(text: string): void;
  /** Called for fatal and non-fatal errors (fallbacks included), in addition to `error` state. */
  onError?(e: Error): void;
}

export interface UseVoice {
  state: VoiceState;
  micLevel: number;
  speakLevel: number;
  progress: { label: string; pct: number } | null;
  start(): Promise<void>;
  stop(): void;
  speak(text: string | AsyncIterable<string>): Promise<void>;
  interrupt(): void;
  setThinking(on: boolean): void;
  /** Most recent error (cleared on start). */
  error: Error | null;
}

const LEVEL_STEP = 0.03;

export function useVoice(opts: VoiceOptions, handlers: VoiceHandlers): UseVoice {
  const [state, setState] = useState<VoiceState>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [speakLevel, setSpeakLevel] = useState(0);
  const [progress, setProgress] = useState<UseVoice['progress']>(null);
  const [error, setError] = useState<Error | null>(null);

  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const engineRef = useRef<{ engine: VoiceEngine; key: string } | null>(null);

  const getEngine = useCallback((): VoiceEngine => {
    const o = optsRef.current;
    const key = `${o.stt}|${o.tts}|${o.lang ?? ''}`;
    if (engineRef.current?.key === key) return engineRef.current.engine;
    engineRef.current?.engine.stop();
    const engine = new VoiceEngine(o, {
      onState: (s) => {
        setState(s);
        if (s === 'listening') setProgress(null);
        if (s === 'idle') {
          setMicLevel(0);
          setSpeakLevel(0);
        }
      },
      onInterim: (t) => handlersRef.current.onInterim?.(t),
      onTranscript: (t) => handlersRef.current.onTranscript(t),
      onMicLevel: (v) => setMicLevel((prev) => (Math.abs(prev - v) >= LEVEL_STEP || v === 0 ? v : prev)),
      onSpeakLevel: (v) => setSpeakLevel((prev) => (Math.abs(prev - v) >= LEVEL_STEP || v === 0 ? v : prev)),
      onProgress: (label, pct) => setProgress({ label, pct }),
      onError: (e) => {
        setError(e);
        handlersRef.current.onError?.(e);
      },
    });
    engineRef.current = { engine, key };
    return engine;
  }, []);

  const start = useCallback(async () => {
    setError(null);
    try {
      await getEngine().start();
    } catch {
      /* already surfaced through onError / `error` */
    }
  }, [getEngine]);

  const stop = useCallback(() => {
    engineRef.current?.engine.stop();
    setProgress(null);
  }, []);

  useEffect(
    () => () => {
      engineRef.current?.engine.stop();
      engineRef.current = null;
    },
    [],
  );

  return useMemo(
    () => ({
      state,
      micLevel,
      speakLevel,
      progress,
      error,
      start,
      stop,
      speak: (text) => getEngine().speak(text),
      interrupt: () => engineRef.current?.engine.interrupt(),
      setThinking: (on) => engineRef.current?.engine.setThinking(on),
    }),
    [state, micLevel, speakLevel, progress, error, start, stop, getEngine],
  );
}
