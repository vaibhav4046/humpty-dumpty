import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VoiceEngine } from './engine';
import type { VoiceCapabilities, VoiceNotice, VoiceOptions, VoiceState } from './types';

export interface VoiceHandlers {
  /** Final text of one completed user turn. */
  onTranscript(text: string): void;
  onInterim?(text: string): void;
  /** Unexpected failure, in addition to `error` state. */
  onError?(e: Error): void;
  /** Non-fatal problem or fallback (mic blocked, model download failed, ...), in addition to `notices` state. */
  onNotice?(n: VoiceNotice): void;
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
  /** Most recent unexpected error (cleared on start). */
  error: Error | null;
  /** Fallbacks and warnings from the current session, oldest first (cleared on start). */
  notices: VoiceNotice[];
  /** What is actually live after fallbacks; null until start() finishes. */
  capabilities: VoiceCapabilities | null;
  /** Push-to-talk: while muted the mic delivers silence. */
  micMuted: boolean;
  setMicMuted(muted: boolean): void;
}

const LEVEL_STEP = 0.03;

export function useVoice(opts: VoiceOptions, handlers: VoiceHandlers): UseVoice {
  const [state, setState] = useState<VoiceState>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [speakLevel, setSpeakLevel] = useState(0);
  const [progress, setProgress] = useState<UseVoice['progress']>(null);
  const [error, setError] = useState<Error | null>(null);
  const [notices, setNotices] = useState<VoiceNotice[]>([]);
  const [capabilities, setCapabilities] = useState<VoiceCapabilities | null>(null);
  const [micMuted, setMuted] = useState(false);
  const mutedRef = useRef(false);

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
          setCapabilities(null);
        }
      },
      onInterim: (t) => handlersRef.current.onInterim?.(t),
      onTranscript: (t) => handlersRef.current.onTranscript(t),
      onMicLevel: (v) => setMicLevel((prev) => (Math.abs(prev - v) >= LEVEL_STEP || v === 0 ? v : prev)),
      onSpeakLevel: (v) => setSpeakLevel((prev) => (Math.abs(prev - v) >= LEVEL_STEP || v === 0 ? v : prev)),
      onProgress: (label, pct) => setProgress({ label, pct }),
      onNotice: (n) => {
        setNotices((prev) => (prev.some((p) => p.message === n.message) ? prev : [...prev, n]));
        handlersRef.current.onNotice?.(n);
      },
      onCapabilities: setCapabilities,
      onError: (e) => {
        setError(e);
        handlersRef.current.onError?.(e);
      },
    });
    engine.setMicMuted(mutedRef.current);
    engineRef.current = { engine, key };
    return engine;
  }, []);

  const start = useCallback(async () => {
    setError(null);
    setNotices([]);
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

  const setMicMuted = useCallback((muted: boolean) => {
    mutedRef.current = muted;
    setMuted(muted);
    engineRef.current?.engine.setMicMuted(muted);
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
      notices,
      capabilities,
      micMuted,
      setMicMuted,
      start,
      stop,
      speak: (text) => getEngine().speak(text),
      interrupt: () => engineRef.current?.engine.interrupt(),
      setThinking: (on) => engineRef.current?.engine.setThinking(on),
    }),
    [state, micLevel, speakLevel, progress, error, notices, capabilities, micMuted, setMicMuted, start, stop, getEngine],
  );
}
