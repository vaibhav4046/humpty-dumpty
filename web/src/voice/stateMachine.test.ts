import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceStateMachine, type MachineHooks } from './stateMachine';
import type { EndpointingPolicy, TurnDecision, TurnInput } from './turnDetector';
import type { VoiceState } from './types';

interface Harness {
  m: VoiceStateMachine;
  states: VoiceState[];
  transcripts: string[];
  interims: string[];
  interrupts: number;
  resets: number;
}

function make(policy?: EndpointingPolicy, onInterrupt?: (m: VoiceStateMachine) => void): Harness {
  const h = { states: [], transcripts: [], interims: [], interrupts: 0, resets: 0 } as unknown as Harness;
  const hooks: MachineHooks = {
    onState: (s) => h.states.push(s),
    onInterim: (t) => h.interims.push(t),
    onTranscript: (t) => h.transcripts.push(t),
    interruptAgent: () => {
      h.interrupts++;
      onInterrupt?.(h.m);
    },
    onTurnReset: () => h.resets++,
  };
  h.m = new VoiceStateMachine(hooks, policy);
  h.m.begin();
  h.m.ready();
  return h;
}

/** One VAD segment: speech start+real start, `speechMs` of speech, then the end event. */
function speak(h: Harness, speechMs: number, transcribing = true): boolean {
  h.m.vadSpeechStart();
  h.m.vadSpeechRealStart();
  vi.advanceTimersByTime(speechMs);
  return h.m.vadSpeechEnd(undefined, transcribing);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => vi.useRealTimers());

describe('lifecycle', () => {
  it('walks idle -> loading -> listening deterministically', () => {
    const h = make();
    expect(h.states).toEqual(['loading', 'listening']);
    expect(h.m.state).toBe('listening');
  });
  it('ignores VAD while loading or idle', () => {
    const m = new VoiceStateMachine({ onState() {}, onInterim() {}, onTranscript() {}, interruptAgent() {} });
    m.vadSpeechStart();
    m.vadSpeechRealStart();
    expect(m.state).toBe('idle');
    m.begin();
    m.vadSpeechStart();
    expect(m.state).toBe('loading');
  });
  it('shutdown returns to idle and cancels pending turn timers', () => {
    const h = make();
    speak(h, 1000);
    h.m.segmentTranscribed('I work here.');
    h.m.shutdown();
    vi.advanceTimersByTime(5000);
    expect(h.m.state).toBe('idle');
    expect(h.transcripts).toEqual([]);
  });
});

describe('turn taking', () => {
  it('goes user_speaking on real speech start and emits the turn after the adaptive wait', () => {
    const h = make();
    h.m.vadSpeechStart();
    expect(h.m.state).toBe('listening'); // raw start alone is not enough
    h.m.vadSpeechRealStart();
    expect(h.m.state).toBe('user_speaking');
    vi.advanceTimersByTime(1500);
    expect(h.m.vadSpeechEnd(undefined, true)).toBe(true);
    h.m.segmentTranscribed('Hello, I am Sam.');
    // complete text: base 600ms, 320ms of which the VAD already waited
    vi.advanceTimersByTime(270);
    expect(h.transcripts).toEqual([]);
    vi.advanceTimersByTime(20);
    expect(h.transcripts).toEqual(['Hello, I am Sam.']);
    expect(h.m.state).toBe('thinking');
    expect(h.states).toEqual(['loading', 'listening', 'user_speaking', 'thinking']);
    expect(h.resets).toBe(1);
  });

  it('keeps the turn open on an unfinished sentence and merges the continuation', () => {
    const h = make();
    speak(h, 1000);
    h.m.segmentTranscribed('I want to');
    vi.advanceTimersByTime(1000); // would have ended a complete sentence long ago
    expect(h.transcripts).toEqual([]);
    expect(h.m.state).toBe('user_speaking');
    speak(h, 1500);
    h.m.segmentTranscribed('become an engineering manager.');
    vi.advanceTimersByTime(400);
    expect(h.transcripts).toEqual(['I want to become an engineering manager.']);
  });

  it('ends an unfinished turn at the extended wait rather than hanging', () => {
    const h = make();
    speak(h, 1000);
    h.m.segmentTranscribed('and then');
    vi.advanceTimersByTime(2500);
    expect(h.transcripts).toEqual(['and then']);
  });

  it('does not finalize while a segment is still being transcribed', () => {
    const h = make();
    speak(h, 1000);
    vi.advanceTimersByTime(5000); // STT slower than any wait
    expect(h.transcripts).toEqual([]);
    h.m.segmentTranscribed('Thanks for asking.');
    expect(h.transcripts).toEqual(['Thanks for asking.']); // silence already long enough
  });

  it('drops turns whose transcript is empty and returns to listening', () => {
    const h = make();
    speak(h, 600);
    h.m.segmentTranscribed('');
    vi.advanceTimersByTime(1500);
    expect(h.transcripts).toEqual([]);
    expect(h.m.state).toBe('listening');
  });

  it('uses the yes/no expectation to answer fast', () => {
    const h = make();
    h.m.setExpectation('yesno');
    speak(h, 500);
    h.m.segmentTranscribed('Yes.');
    expect(h.transcripts).toEqual(['Yes.']); // 320ms VAD wait already exceeds the 300ms policy
  });

  it('clears the expectation after one turn', () => {
    const seen: (string | undefined)[] = [];
    const policy: EndpointingPolicy = {
      update: (i: TurnInput): TurnDecision => {
        seen.push(i.expect);
        return { endOfTurn: true, waitMs: 0, confidence: 1, reason: 'test' };
      },
    };
    const h = make(policy);
    h.m.setExpectation('yesno');
    speak(h, 500);
    h.m.segmentTranscribed('Yes.');
    h.m.setThinking(false);
    speak(h, 500);
    h.m.segmentTranscribed('More.');
    expect(seen).toEqual(['yesno', undefined]);
  });

  it('browser STT path: live text drives interim output and the final turn', () => {
    const h = make();
    h.m.setLiveText('hello'); // arrives before VAD confirms speech
    speak(h, 800, false);
    h.m.setLiveText('hello there I am sam');
    expect(h.interims.at(-1)).toBe('hello there I am sam');
    vi.advanceTimersByTime(700); // no terminal punctuation => 840ms wait
    expect(h.transcripts).toEqual(['hello there I am sam']);
  });

  it('browser STT path: gives up on an empty turn', () => {
    const h = make();
    speak(h, 400, false);
    vi.advanceTimersByTime(1100); // 1500ms give-up minus the 320ms the VAD already waited
    expect(h.m.state).toBe('user_speaking');
    vi.advanceTimersByTime(100);
    expect(h.m.state).toBe('listening');
    expect(h.transcripts).toEqual([]);
  });

  it('a misfire never leaves listening', () => {
    const h = make();
    h.m.vadSpeechStart();
    h.m.vadMisfire();
    vi.advanceTimersByTime(5000);
    expect(h.states).toEqual(['loading', 'listening']);
  });

  it('speech while thinking starts a new user turn', () => {
    const h = make();
    speak(h, 500);
    h.m.segmentTranscribed('First question?');
    vi.advanceTimersByTime(600);
    expect(h.m.state).toBe('thinking');
    h.m.vadSpeechStart();
    h.m.vadSpeechRealStart();
    expect(h.m.state).toBe('user_speaking');
  });

  it('a resumed speech segment cancels a scheduled end of turn', () => {
    const h = make();
    speak(h, 800);
    h.m.segmentTranscribed('So I started in finance.');
    vi.advanceTimersByTime(200);
    h.m.vadSpeechStart();
    h.m.vadSpeechRealStart();
    vi.advanceTimersByTime(3000);
    expect(h.transcripts).toEqual([]);
  });

  it('accepts an async endpointing policy and ignores stale answers', async () => {
    let calls = 0;
    const policy: EndpointingPolicy = {
      update: async () => {
        const n = ++calls;
        await Promise.resolve();
        return { endOfTurn: n > 1, waitMs: 100, confidence: 0.5, reason: 'async' };
      },
    };
    const h = make(policy);
    speak(h, 500);
    h.m.segmentTranscribed('Hello there.'); // call 1 (stale once the user resumes below)
    h.m.vadSpeechStart();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.transcripts).toEqual([]);
    h.m.vadSpeechRealStart();
    h.m.vadSpeechEnd(undefined, false);
    await vi.advanceTimersByTimeAsync(10);
    expect(h.transcripts).toEqual(['Hello there.']);
  });
});

describe('agent speech and barge-in', () => {
  function agentTalking(onInterrupt?: (m: VoiceStateMachine) => void): Harness {
    const h = make(undefined, onInterrupt);
    h.m.setThinking(true);
    h.m.agentSpeechStart();
    vi.advanceTimersByTime(500); // past the echo guard
    return h;
  }

  it('thinking -> agent_speaking -> listening', () => {
    const h = make();
    h.m.setThinking(true);
    h.m.agentSpeechStart();
    h.m.agentSpeechEnd();
    expect(h.states).toEqual(['loading', 'listening', 'thinking', 'agent_speaking', 'listening']);
  });

  it('setThinking(false) without speech returns to listening; ignores user_speaking', () => {
    const h = make();
    h.m.setThinking(true);
    h.m.setThinking(false);
    expect(h.m.state).toBe('listening');
    h.m.vadSpeechStart();
    h.m.vadSpeechRealStart();
    h.m.setThinking(true);
    expect(h.m.state).toBe('user_speaking');
  });

  it('does not interrupt for speech shorter than the sustain window', () => {
    const h = agentTalking();
    h.m.vadSpeechStart();
    vi.advanceTimersByTime(200);
    expect(h.m.vadSpeechEnd(new Float32Array(1), true)).toBe(false); // echo: not transcribed
    vi.advanceTimersByTime(1000);
    expect(h.interrupts).toBe(0);
    expect(h.m.state).toBe('agent_speaking');
  });

  it('interrupts after 250ms of sustained speech and switches to user_speaking', () => {
    const h = agentTalking();
    h.m.vadSpeechStart();
    vi.advanceTimersByTime(249);
    expect(h.interrupts).toBe(0);
    vi.advanceTimersByTime(2);
    expect(h.interrupts).toBe(1);
    expect(h.m.state).toBe('user_speaking');
  });

  it('transcribes the barge-in segment as the next turn', () => {
    const h = agentTalking();
    h.m.vadSpeechStart();
    h.m.vadSpeechRealStart();
    vi.advanceTimersByTime(1200);
    expect(h.m.vadSpeechEnd(undefined, true)).toBe(true);
    h.m.segmentTranscribed('Wait, stop.');
    vi.advanceTimersByTime(400);
    expect(h.transcripts).toEqual(['Wait, stop.']);
  });

  it('applies the echo guard right after agent audio starts', () => {
    const h = make();
    h.m.setThinking(true);
    h.m.agentSpeechStart();
    vi.advanceTimersByTime(50);
    h.m.vadSpeechStart(); // 100ms of guard left + 250ms sustain
    vi.advanceTimersByTime(300);
    expect(h.interrupts).toBe(0);
    vi.advanceTimersByTime(60);
    expect(h.interrupts).toBe(1);
  });

  it('a misfire during agent speech cancels the pending barge-in', () => {
    const h = agentTalking();
    h.m.vadSpeechStart();
    vi.advanceTimersByTime(100);
    h.m.vadMisfire();
    vi.advanceTimersByTime(1000);
    expect(h.interrupts).toBe(0);
  });

  it('is safe if the interrupt hook ends agent speech synchronously', () => {
    const h = agentTalking((m) => m.agentSpeechEnd());
    h.m.vadSpeechStart();
    vi.advanceTimersByTime(260);
    expect(h.m.state).toBe('user_speaking');
  });

  it('canAgentSpeak reflects the state', () => {
    const h = make();
    expect(h.m.canAgentSpeak()).toBe(true);
    h.m.vadSpeechStart();
    h.m.vadSpeechRealStart();
    expect(h.m.canAgentSpeak()).toBe(false);
  });

  it('agentSpeechEnd after a barge-in does not clobber user_speaking', () => {
    const h = agentTalking();
    h.m.vadSpeechStart();
    vi.advanceTimersByTime(300);
    h.m.agentSpeechEnd();
    expect(h.m.state).toBe('user_speaking');
  });
});
