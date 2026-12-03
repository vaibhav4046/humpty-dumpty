import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpeechPipeline, type TtsBackend } from './pipeline';

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

interface Fake extends TtsBackend<string> {
  log: string[];
}

function fakeBackend(prepMs = 100, playMs = 300, failOn?: string): Fake {
  const log: string[] = [];
  return {
    log,
    async prepare(s, signal) {
      log.push(`prep:${s}`);
      await sleep(prepMs, signal);
      if (s === failOn) throw new Error('synth failed');
      return s;
    },
    async play(p, signal) {
      log.push(`play:${p}`);
      await sleep(playMs, signal);
      log.push(signal.aborted ? `cut:${p}` : `done:${p}`);
    },
    stop() {
      log.push('stop');
    },
  };
}

async function* tokens(parts: string[], gapMs: number) {
  for (const p of parts) {
    await sleep(gapMs);
    yield p;
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(backend = fakeBackend(), allow = true) {
  const events: string[] = [];
  const pipe = new SpeechPipeline(backend, {
    onStart: () => (events.push('start'), allow),
    onIdle: () => events.push('idle'),
  });
  return { pipe, backend, events };
}

describe('SpeechPipeline', () => {
  it('speaks sentences in order, signalling start once and idle once', async () => {
    const { pipe, backend, events } = setup();
    const p = pipe.speak('One. Two. Three.');
    await vi.advanceTimersByTimeAsync(5000);
    await p;
    expect(backend.log.filter((l) => l.startsWith('play:'))).toEqual(['play:One.', 'play:Two.', 'play:Three.']);
    expect(events).toEqual(['start', 'idle']);
    expect(pipe.busy).toBe(false);
  });

  it('prepares the next sentence while the current one is still playing', async () => {
    const { pipe, backend } = setup();
    void pipe.speak('One. Two.');
    await vi.advanceTimersByTimeAsync(150); // One is playing (prep 100ms), play ends at 400ms
    expect(backend.log).toContain('play:One.');
    expect(backend.log).toContain('prep:Two.');
    expect(backend.log).not.toContain('done:One.');
  });

  it('starts speaking the first sentence of a token stream before the stream ends', async () => {
    const { pipe, backend } = setup();
    const p = pipe.speak(tokens(['Hello the', 're. This is', ' still comin', 'g in.'], 200));
    await vi.advanceTimersByTimeAsync(700); // after the 2nd token the first sentence is complete
    expect(backend.log).toContain('play:Hello there.');
    expect(backend.log).not.toContain('prep:This is still coming in.');
    await vi.advanceTimersByTimeAsync(5000);
    await p;
    expect(backend.log).toContain('done:This is still coming in.');
  });

  it('cancel stops audio, drops the queue and resolves speak()', async () => {
    const { pipe, backend } = setup();
    const p = pipe.speak('One. Two. Three.');
    await vi.advanceTimersByTimeAsync(250);
    pipe.cancel();
    await vi.advanceTimersByTimeAsync(10);
    await p;
    expect(backend.log).toContain('stop');
    expect(backend.log).toContain('cut:One.');
    expect(backend.log).not.toContain('play:Three.');
    expect(pipe.busy).toBe(false);
  });

  it('cancel closes a pending token stream', async () => {
    const { pipe } = setup();
    let returned = false;
    const stream: AsyncIterable<string> = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<string>>(() => undefined), // never yields
        return: async () => {
          returned = true;
          return { done: true, value: undefined };
        },
      }),
    };
    const p = pipe.speak(stream);
    await vi.advanceTimersByTimeAsync(100);
    pipe.cancel();
    await vi.advanceTimersByTimeAsync(10);
    await p;
    expect(returned).toBe(true);
  });

  it('can speak again after a cancel', async () => {
    const { pipe, backend } = setup();
    void pipe.speak('Old one.');
    await vi.advanceTimersByTimeAsync(150);
    pipe.cancel();
    const p = pipe.speak('Fresh.');
    await vi.advanceTimersByTimeAsync(2000);
    await p;
    expect(backend.log).toContain('done:Fresh.');
  });

  it('queues overlapping speak() calls instead of talking over itself', async () => {
    const { pipe, backend } = setup();
    const a = pipe.speak('First.');
    const b = pipe.speak('Second.');
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all([a, b]);
    expect(backend.log.filter((l) => l.startsWith('play:') || l.startsWith('done:'))).toEqual([
      'play:First.',
      'done:First.',
      'play:Second.',
      'done:Second.',
    ]);
  });

  it('does not play when onStart vetoes (user is talking)', async () => {
    const { pipe, backend } = setup(fakeBackend(), false);
    const p = pipe.speak('Hello.');
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    expect(backend.log.some((l) => l.startsWith('play:'))).toBe(false);
  });

  it('skips sentences with nothing speakable', async () => {
    const { pipe, backend } = setup();
    const p = pipe.speak('***\n\nReal words.');
    await vi.advanceTimersByTimeAsync(2000);
    await p;
    expect(backend.log.filter((l) => l.startsWith('prep:'))).toEqual(['prep:Real words.']);
  });

  it('rejects speak() when synthesis fails', async () => {
    const { pipe } = setup(fakeBackend(100, 300, 'Boom.'));
    const p = pipe.speak('Boom.');
    const assertion = expect(p).rejects.toThrow('synth failed');
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
    expect(pipe.busy).toBe(false);
  });
});
