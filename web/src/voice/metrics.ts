/**
 * Latency instrumentation for the voice loop, kept in memory. One record per spoken user turn:
 *
 *   speechEnd      last VAD "speech end" of the turn (the user stopped talking)
 *   transcript     final text handed to the app (STT finished AND the end-of-turn detector decided the turn is over)
 *   firstToken     first chunk of the reply reached the voice engine (LLM + network)
 *   firstAudio     first sentence is synthesized and handed to the speaker (audio scheduled; real output adds outputLatencyMs)
 *
 *   endpointMs = transcript - speechEnd   (STT time + the deliberate end-of-turn wait)
 *   replyMs    = firstToken - transcript  (server + LLM time to first token)
 *   ttsMs      = firstAudio - firstToken  (wait for the first full sentence + synthesis)
 *   totalMs    = firstAudio - speechEnd   (the number the roadmap target is about)
 *
 * Exposed as `window.__hdVoiceMetrics` so numbers can be read from a real session. Nothing leaves the device.
 */

export interface TurnTiming {
  /** performance.now() timestamps, ms. Null = that stage was not reached. */
  speechEndAt: number;
  sttSegmentAt: number | null;
  transcriptAt: number | null;
  firstTokenAt: number | null;
  firstAudioAt: number | null;
  chars: number;
  tags: Readonly<Record<string, string>>;
  complete: boolean;
  endpointMs: number | null;
  replyMs: number | null;
  ttsMs: number | null;
  totalMs: number | null;
}

export interface BargeInTiming {
  /** VAD heard speech while the agent was talking. */
  voiceAt: number;
  /** Agent audio was cut. */
  stoppedAt: number | null;
  stopMs: number | null;
}

export interface Stat {
  n: number;
  min: number;
  median: number;
  p95: number;
  max: number;
}

export interface MetricsSummary {
  turns: number;
  completeTurns: number;
  totalMs: Stat | null;
  endpointMs: Stat | null;
  replyMs: Stat | null;
  ttsMs: Stat | null;
  bargeInStopMs: Stat | null;
  /** AudioContext base + output latency in ms (added to totalMs on the real speaker path; null for browser TTS). */
  outputLatencyMs: number | null;
}

type Pending = Omit<TurnTiming, 'endpointMs' | 'replyMs' | 'ttsMs' | 'totalMs' | 'complete'>;

const diff = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : Math.max(0, Math.round(a - b)));

export function stat(values: number[]): Stat | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const at = (q: number): number => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))];
  return { n: s.length, min: s[0], median: at(0.5), p95: at(0.95), max: s[s.length - 1] };
}

export class LatencyRecorder {
  private done: TurnTiming[] = [];
  private pending: Pending | null = null;
  private barges: BargeInTiming[] = [];
  private tags: Record<string, string> = {};
  outputLatencyMs: number | null = null;

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly max = 50,
  ) {}

  /** Labels copied onto the turns that start after this call (e.g. stt/tts engine in use). */
  setTags(tags: Record<string, string>): void {
    this.tags = { ...tags };
  }

  /** The user stopped speaking (accepted VAD segment). Called once per segment; the last one in a turn counts. */
  speechEnd(): void {
    const t = this.now();
    if (this.pending && this.pending.transcriptAt === null) {
      this.pending = { ...this.pending, speechEndAt: t, sttSegmentAt: null };
      return;
    }
    if (this.pending) this.finish(false); // the previous turn never reached audio (barge-in, error): keep it as incomplete
    this.pending = {
      speechEndAt: t,
      sttSegmentAt: null,
      transcriptAt: null,
      firstTokenAt: null,
      firstAudioAt: null,
      chars: 0,
      tags: this.tags,
    };
  }

  /** Whisper finished the last segment (Whisper path only). */
  sttSegment(): void {
    if (this.pending && this.pending.transcriptAt === null) this.pending = { ...this.pending, sttSegmentAt: this.now() };
  }

  transcript(text: string): void {
    if (this.pending && this.pending.transcriptAt === null) this.pending = { ...this.pending, transcriptAt: this.now(), chars: text.length };
  }

  firstToken(): void {
    if (this.pending && this.pending.transcriptAt !== null && this.pending.firstTokenAt === null) {
      this.pending = { ...this.pending, firstTokenAt: this.now() };
    }
  }

  firstAudio(): void {
    if (this.pending && this.pending.firstTokenAt !== null && this.pending.firstAudioAt === null) {
      this.pending = { ...this.pending, firstAudioAt: this.now() };
      this.finish(true);
    }
  }

  bargeInStart(): void {
    if (this.barges.length && this.barges[this.barges.length - 1].stoppedAt === null) return;
    this.barges = [...this.barges, { voiceAt: this.now(), stoppedAt: null, stopMs: null }].slice(-this.max);
  }

  bargeInStopped(): void {
    const last = this.barges[this.barges.length - 1];
    if (!last || last.stoppedAt !== null) return;
    const stoppedAt = this.now();
    this.barges = [...this.barges.slice(0, -1), { ...last, stoppedAt, stopMs: Math.round(stoppedAt - last.voiceAt) }];
  }

  /** Completed turns, oldest first, plus the turn in progress as the last element if any. */
  get turns(): TurnTiming[] {
    return this.pending ? [...this.done, this.derive(this.pending, false)] : [...this.done];
  }

  get bargeIns(): BargeInTiming[] {
    return [...this.barges];
  }

  summary(): MetricsSummary {
    const ok = this.done.filter((t) => t.complete);
    const nums = (pick: (t: TurnTiming) => number | null): number[] => ok.map(pick).filter((v): v is number => v !== null);
    return {
      turns: this.done.length,
      completeTurns: ok.length,
      totalMs: stat(nums((t) => t.totalMs)),
      endpointMs: stat(nums((t) => t.endpointMs)),
      replyMs: stat(nums((t) => t.replyMs)),
      ttsMs: stat(nums((t) => t.ttsMs)),
      bargeInStopMs: stat(this.barges.map((b) => b.stopMs).filter((v): v is number => v !== null)),
      outputLatencyMs: this.outputLatencyMs,
    };
  }

  clear(): void {
    this.done = [];
    this.pending = null;
    this.barges = [];
  }

  private finish(complete: boolean): void {
    if (!this.pending) return;
    this.done = [...this.done, this.derive(this.pending, complete)].slice(-this.max);
    this.pending = null;
  }

  private derive(p: Pending, complete: boolean): TurnTiming {
    return {
      ...p,
      complete,
      endpointMs: diff(p.transcriptAt, p.speechEndAt),
      replyMs: diff(p.firstTokenAt, p.transcriptAt),
      ttsMs: diff(p.firstAudioAt, p.firstTokenAt),
      totalMs: diff(p.firstAudioAt, p.speechEndAt),
    };
  }
}

/** Shared recorder for the page. */
export const voiceMetrics = new LatencyRecorder();

declare global {
  interface Window {
    __hdVoiceMetrics?: {
      readonly turns: TurnTiming[];
      readonly bargeIns: BargeInTiming[];
      summary(): MetricsSummary;
      clear(): void;
    };
  }
}

if (typeof window !== 'undefined') {
  window.__hdVoiceMetrics = {
    get turns() {
      return voiceMetrics.turns;
    },
    get bargeIns() {
      return voiceMetrics.bargeIns;
    },
    summary: () => voiceMetrics.summary(),
    clear: () => voiceMetrics.clear(),
  };
}
