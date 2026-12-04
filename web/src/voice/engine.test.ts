// @vitest-environment jsdom
/**
 * Engine wiring with every browser resource mocked (no mic, no audio, no models): degradation paths,
 * latency instrumentation, barge-in, push-to-talk. The decision logic itself is covered by stateMachine.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoiceCapabilities, VoiceNotice, VoiceState } from './types';
import type { TurnDecision } from './turnDetector';

const m = vi.hoisted(() => {
  const speaker = {
    label: 'browser' as const,
    cancel: vi.fn(),
    dispose: vi.fn(),
    speak: vi.fn(),
    onStart: undefined as undefined | (() => boolean),
  };
  const stt = { whisper: { transcribe: vi.fn(), dispose: vi.fn() }, browser: null, label: 'whisper-wasm' as const };
  const vadHandlers: { current: Record<string, (...a: unknown[]) => void> } = { current: {} };
  const micSession = { setMuted: vi.fn(), close: vi.fn(), aec: true, stream: {} as MediaStream, context: {} as AudioContext };
  return {
    speaker,
    stt,
    vadHandlers,
    micSession,
    openMic: vi.fn(),
    loadStt: vi.fn(),
    loadTts: vi.fn(),
    createVad: vi.fn(),
    vad: { start: vi.fn(async () => undefined), destroy: vi.fn(async () => undefined) },
  };
});

vi.mock('./mic', () => ({
  openMic: m.openMic,
  LevelMeter: class {
    input = {};
    start() {}
    dispose() {}
  },
}));
vi.mock('./vad', () => ({ createVad: m.createVad, VAD_TUNING: { redemptionMs: 320 } }));
vi.mock('./engineLoaders', () => ({ loadStt: m.loadStt, loadTts: m.loadTts }));
vi.mock('./cache', () => ({ requestPersistence: async () => true }));

import { VoiceEngine } from './engine';
import { LatencyRecorder } from './metrics';

class FakeAudioContext {
  state = 'running';
  baseLatency = 0.01;
  outputLatency = 0.04;
  resume = async () => undefined;
  close = vi.fn(async () => undefined);
  createMediaStreamSource = () => ({ connect: () => undefined });
}

const endNow: { update(): TurnDecision } = { update: () => ({ endOfTurn: true, waitMs: 0, confidence: 1, reason: 'test' }) };

interface Seen {
  states: VoiceState[];
  notices: VoiceNotice[];
  caps: VoiceCapabilities[];
  transcripts: string[];
  errors: Error[];
}

function build() {
  const seen: Seen = { states: [], notices: [], caps: [], transcripts: [], errors: [] };
  const clock = { t: 0 };
  const metrics = new LatencyRecorder(() => clock.t);
  const engine = new VoiceEngine(
    { stt: 'whisper', tts: 'kokoro' },
    {
      onState: (s) => seen.states.push(s),
      onTranscript: (t) => seen.transcripts.push(t),
      onNotice: (n) => seen.notices.push(n),
      onCapabilities: (c) => seen.caps.push(c),
      onError: (e) => seen.errors.push(e),
    },
    endNow,
    metrics,
  );
  return { engine, seen, metrics, clock };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', FakeAudioContext);
  m.speaker.cancel.mockReset();
  m.speaker.speak.mockReset().mockResolvedValue(undefined);
  m.stt.whisper.transcribe.mockReset();
  m.micSession.setMuted.mockReset();
  m.openMic.mockReset().mockResolvedValue(m.micSession);
  m.createVad.mockReset().mockImplementation(async (_mic: unknown, h: Record<string, (...a: unknown[]) => void>) => {
    m.vadHandlers.current = h;
    return m.vad;
  });
  m.loadStt.mockReset().mockResolvedValue(m.stt);
  m.loadTts.mockReset().mockImplementation(async (_k: unknown, _c: unknown, _l: unknown, hooks: { onStart(): boolean; onIdle(): void }) => {
    m.speaker.onStart = hooks.onStart;
    return m.speaker;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('degradation instead of failure', () => {
  it('mic denied: start() still resolves, replies can be spoken, and the user is told how to fix it', async () => {
    m.openMic.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const { engine, seen } = build();
    await engine.start();
    expect(seen.errors).toEqual([]);
    expect(seen.notices.map((n) => n.kind)).toContain('mic-denied');
    expect(seen.caps[0]).toMatchObject({ listening: false, stt: 'none', tts: 'browser' });
    expect(m.createVad).not.toHaveBeenCalled();
    expect(m.loadStt).not.toHaveBeenCalled();
    expect(engine.state).toBe('listening');
    await engine.speak('Hello there.');
    expect(m.speaker.speak).toHaveBeenCalledWith('Hello there.');
    engine.stop();
  });

  it('no speech recognition and no speech output: text only, speak() just drains the stream', async () => {
    m.loadStt.mockResolvedValue(null);
    m.loadTts.mockResolvedValue(null);
    const { engine, seen } = build();
    await engine.start();
    expect(seen.caps[0]).toMatchObject({ listening: false, stt: 'none', tts: 'none' });
    expect(m.vad.destroy).toHaveBeenCalled(); // the lone VAD is released
    expect(m.micSession.close).toHaveBeenCalled();
    async function* tokens() {
      yield 'Hi ';
      yield 'there.';
    }
    await expect(engine.speak(tokens())).resolves.toBeUndefined();
    engine.stop();
  });

  it('VAD failing to start degrades to speak-only with a notice instead of rejecting', async () => {
    m.createVad.mockRejectedValue(new Error('worklet 404'));
    const { engine, seen } = build();
    await engine.start();
    expect(seen.notices.some((n) => /worklet 404/.test(n.message))).toBe(true);
    expect(seen.caps[0].listening).toBe(false);
    engine.stop();
  });

  it('reports what is live when everything loads', async () => {
    const { engine, seen } = build();
    await engine.start();
    expect(seen.caps[0]).toEqual({ listening: true, stt: 'whisper-wasm', tts: 'browser', aec: true });
    expect(seen.notices).toEqual([]);
    engine.stop();
  });

  it('stop() releases context, mic and speaker; start() after stop() works', async () => {
    const { engine } = build();
    await engine.start();
    engine.stop();
    expect(m.micSession.close).toHaveBeenCalled();
    expect(m.speaker.dispose).toHaveBeenCalled();
    expect(engine.state).toBe('idle');
    await engine.start();
    expect(engine.state).toBe('listening');
    engine.stop();
  });
});

describe('latency instrumentation and barge-in through the engine', () => {
  it('records speech end -> transcript -> first token -> first audio for a spoken turn', async () => {
    const { engine, seen, metrics, clock } = build();
    await engine.start();
    m.stt.whisper.transcribe.mockResolvedValue('I work in logistics');

    clock.t = 1000;
    m.vadHandlers.current.onSpeechStart();
    m.vadHandlers.current.onSpeechRealStart();
    vi.advanceTimersByTime(900);
    clock.t = 2000;
    m.vadHandlers.current.onSpeechEnd(new Float32Array(16000));
    clock.t = 2400; // Whisper answers
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.transcripts).toEqual(['I work in logistics']);
    expect(engine.state).toBe('thinking');

    // reply streams in; first token at t=2900, first audio at t=3300
    async function* reply() {
      clock.t = 2900;
      yield 'Great. ';
      yield 'Tell me more.';
    }
    m.speaker.speak.mockImplementation(async (input: AsyncIterable<string>) => {
      for await (const c of input) void c;
      clock.t = 3300;
      expect(m.speaker.onStart?.()).toBe(true);
    });
    await engine.speak(reply());

    const [turn] = metrics.turns;
    expect(turn.complete).toBe(true);
    expect(turn.endpointMs).toBe(400);
    expect(turn.replyMs).toBe(500);
    expect(turn.ttsMs).toBe(400);
    expect(turn.totalMs).toBe(1300);
    expect(turn.tags).toEqual({ stt: 'whisper-wasm', tts: 'browser' });
    expect(metrics.summary().outputLatencyMs).toBe(50);
    expect(engine.state).toBe('agent_speaking');
    engine.stop();
  });

  it('user speech during agent speech cancels the speaker (queue cleared) and records how long that took', async () => {
    const { engine, metrics, clock } = build();
    await engine.start();
    engine.setThinking(true);
    expect(m.speaker.onStart?.()).toBe(true); // agent starts talking
    expect(engine.state).toBe('agent_speaking');

    clock.t = 5000;
    m.vadHandlers.current.onSpeechStart();
    clock.t = 5300;
    await vi.advanceTimersByTimeAsync(500); // echo guard + sustain window pass
    expect(m.speaker.cancel).toHaveBeenCalledTimes(1);
    expect(engine.state).toBe('user_speaking');
    expect(metrics.bargeIns).toHaveLength(1);
    expect(metrics.bargeIns[0].stopMs).toBe(300);
    engine.stop();
  });

  it('a typed reply (no spoken turn) leaves no latency record', async () => {
    const { engine, metrics } = build();
    await engine.start();
    await engine.speak('Welcome back.');
    m.speaker.onStart?.();
    expect(metrics.turns).toEqual([]);
    engine.stop();
  });
});

describe('push-to-talk', () => {
  it('mutes and unmutes the mic track, and re-applies the setting on the next start', async () => {
    const { engine } = build();
    engine.setMicMuted(true); // before start
    await engine.start();
    expect(m.micSession.setMuted).toHaveBeenLastCalledWith(true);
    engine.setMicMuted(false);
    expect(m.micSession.setMuted).toHaveBeenLastCalledWith(false);
    engine.stop();
  });
});
