import { describe, expect, it } from 'vitest';
import { LatencyRecorder, stat } from './metrics';

function clock() {
  let t = 1000;
  return { now: () => t, advance: (ms: number) => void (t += ms) };
}

describe('LatencyRecorder', () => {
  it('records speech end -> transcript -> first token -> first audio for one turn', () => {
    const c = clock();
    const r = new LatencyRecorder(c.now);
    r.setTags({ stt: 'whisper-wasm', tts: 'kokoro-wasm' });
    r.speechEnd();
    c.advance(120);
    r.sttSegment();
    c.advance(380);
    r.transcript('hello there');
    c.advance(300);
    r.firstToken();
    c.advance(250);
    r.firstAudio();
    const [t] = r.turns;
    expect(t.complete).toBe(true);
    expect([t.endpointMs, t.replyMs, t.ttsMs, t.totalMs]).toEqual([500, 300, 250, 1050]);
    expect(t.tags).toEqual({ stt: 'whisper-wasm', tts: 'kokoro-wasm' });
    expect(t.chars).toBe(11);
    expect(r.summary().totalMs?.median).toBe(1050);
  });

  it('ignores replies that do not belong to a spoken turn (typed text, greetings)', () => {
    const r = new LatencyRecorder(clock().now);
    r.transcript('typed');
    r.firstToken();
    r.firstAudio();
    expect(r.turns).toEqual([]);
  });

  it('the last speech end of a turn counts when the user speaks in several segments', () => {
    const c = clock();
    const r = new LatencyRecorder(c.now);
    r.speechEnd();
    c.advance(400);
    r.speechEnd(); // second clause of the same turn
    c.advance(100);
    r.transcript('a b');
    r.firstToken();
    r.firstAudio();
    expect(r.turns[0].endpointMs).toBe(100);
    expect(r.turns).toHaveLength(1);
  });

  it('keeps a turn that never reached audio as incomplete when the next turn starts', () => {
    const c = clock();
    const r = new LatencyRecorder(c.now);
    r.speechEnd();
    r.transcript('one');
    c.advance(50);
    r.speechEnd(); // user spoke again before any reply audio
    const turns = r.turns;
    expect(turns).toHaveLength(2);
    expect(turns[0].complete).toBe(false);
    expect(r.summary().completeTurns).toBe(0);
  });

  it('measures how fast an interrupt stops the voice', () => {
    const c = clock();
    const r = new LatencyRecorder(c.now);
    r.bargeInStart();
    c.advance(260);
    r.bargeInStopped();
    r.bargeInStopped(); // second call is a no-op
    expect(r.bargeIns).toHaveLength(1);
    expect(r.summary().bargeInStopMs?.median).toBe(260);
  });

  it('caps stored turns and clears', () => {
    const r = new LatencyRecorder(clock().now, 3);
    for (let i = 0; i < 5; i++) {
      r.speechEnd();
      r.transcript('x');
      r.firstToken();
      r.firstAudio();
    }
    expect(r.turns).toHaveLength(3);
    r.clear();
    expect(r.turns).toEqual([]);
  });
});

describe('stat', () => {
  it('computes min, median, p95, max', () => {
    expect(stat([])).toBeNull();
    expect(stat([5, 1, 3, 2, 4])).toEqual({ n: 5, min: 1, median: 3, p95: 5, max: 5 });
  });
});
