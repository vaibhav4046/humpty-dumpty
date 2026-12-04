/**
 * SpeechPipeline: sentence-by-sentence speaking with one-sentence lookahead and instant cancel.
 * Backend-agnostic (Kokoro synthesizes audio ahead of time; the browser backend just queues utterances),
 * and DOM-free so it is unit-testable.
 */
import { SentenceSplitter, cleanForSpeech, splitSentences } from '../sentence';

export interface TtsBackend<P> {
  /** Do the slow part (synthesis) for one sentence. */
  prepare(sentence: string, signal: AbortSignal): Promise<P>;
  /** Play prepared audio; resolves when finished, or promptly once `signal` aborts. */
  play(prepared: P, signal: AbortSignal): Promise<void>;
  /** Cut off whatever is sounding right now. */
  stop(): void;
}

export interface PipelineHooks {
  /** First audio of a speak() call is ready. Return false to veto (e.g. the user is talking). */
  onStart(): boolean;
  /** Nothing is speaking or queued any more. */
  onIdle(): void;
}

class AsyncQueue<T> {
  private items: T[] = [];
  private waiter: ((v: T | null) => void) | null = null;
  private closed = false;

  push(v: T): void {
    if (this.closed) return;
    if (this.waiter) {
      this.waiter(v);
      this.waiter = null;
    } else this.items.push(v);
  }

  close(): void {
    this.closed = true;
    this.waiter?.(null);
    this.waiter = null;
  }

  shift(): Promise<T | null> {
    if (this.items.length) return Promise.resolve(this.items.shift() as T);
    if (this.closed) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.waiter = resolve;
    });
  }
}

const ABORTED = Symbol('aborted');
const aborted = (signal: AbortSignal): Promise<typeof ABORTED> =>
  new Promise((resolve) => {
    if (signal.aborted) resolve(ABORTED);
    else signal.addEventListener('abort', () => resolve(ABORTED), { once: true });
  });

export class SpeechPipeline<P> {
  private ctrl = new AbortController();
  private tail: Promise<void> = Promise.resolve();
  private active = 0;

  constructor(
    private readonly backend: TtsBackend<P>,
    private readonly hooks: PipelineHooks,
  ) {}

  get busy(): boolean {
    return this.active > 0;
  }

  speak(input: string | AsyncIterable<string>): Promise<void> {
    const signal = this.ctrl.signal;
    this.active++;
    const job = this.tail.then(() => (signal.aborted ? undefined : this.run(input, signal)));
    this.tail = job.catch(() => undefined);
    return job.finally(() => {
      this.active--;
      if (this.active === 0) this.hooks.onIdle();
    });
  }

  /** Abort everything: current audio, synthesis in flight, queued jobs and the token stream. */
  cancel(): void {
    this.ctrl.abort();
    this.ctrl = new AbortController();
    this.backend.stop();
  }

  private produce(input: string | AsyncIterable<string>, q: AsyncQueue<string>, signal: AbortSignal): Promise<void> {
    const push = (sentences: string[]) => sentences.forEach((s) => q.push(s));
    if (typeof input === 'string') {
      push(splitSentences(input));
      q.close();
      return Promise.resolve();
    }
    return (async () => {
      const splitter = new SentenceSplitter(true);
      const it = input[Symbol.asyncIterator]();
      try {
        for (;;) {
          const r = await Promise.race([it.next(), aborted(signal)]);
          if (r === ABORTED) {
            void it.return?.(undefined)?.catch?.(() => undefined);
            return;
          }
          if (r.done) break;
          push(splitter.push(r.value));
        }
        push(splitter.flush());
      } finally {
        q.close();
      }
    })();
  }

  private async run(input: string | AsyncIterable<string>, signal: AbortSignal): Promise<void> {
    const q = new AsyncQueue<string>();
    const producer = this.produce(input, q, signal);
    const prepareNext = async (): Promise<Promise<P> | null> => {
      for (;;) {
        const s = await Promise.race([q.shift(), aborted(signal)]);
        if (s === ABORTED || s === null) return null;
        const text = cleanForSpeech(s);
        if (!text) continue;
        const p = this.backend.prepare(text, signal);
        p.catch(() => undefined); // surfaced when awaited below; avoid unhandled rejection if aborted first
        return p;
      }
    };

    try {
      let current = await prepareNext();
      let started = false;
      while (current && !signal.aborted) {
        const next = prepareNext(); // overlaps synthesis of N+1 with playback of N
        const audio = await Promise.race([current, aborted(signal)]);
        if (audio === ABORTED) break;
        if (!started) {
          started = true;
          if (!this.hooks.onStart()) {
            this.cancel();
            break;
          }
        }
        await this.backend.play(audio as P, signal);
        current = await next;
      }
    } catch (e) {
      if (!signal.aborted) throw e;
    } finally {
      q.close();
      await producer.catch(() => undefined);
    }
  }
}
