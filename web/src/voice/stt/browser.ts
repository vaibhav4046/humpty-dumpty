/**
 * Web Speech API recognition (continuous + interim). Gives the turn's text so far; end-of-turn timing still
 * comes from the VAD + TurnDetector. PRIVACY NOTE: in Chrome this streams audio to a cloud service; use the
 * 'whisper' option for fully local STT.
 */
import { dbg } from '../logger';

interface SpeechAlternativeLike {
  transcript: string;
}
interface SpeechResultLike {
  isFinal: boolean;
  [index: number]: SpeechAlternativeLike;
}
interface SpeechResultListLike {
  length: number;
  [index: number]: SpeechResultLike;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: SpeechResultListLike }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => SpeechRecognitionLike;

function ctor(): RecognitionCtor | undefined {
  const w = globalThis as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const isBrowserSttSupported = (): boolean => ctor() !== undefined;

const FATAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);
const RESTART_DELAY_MS = 150;

export class BrowserStt {
  private rec: SpeechRecognitionLike | null = null;
  private running = false;
  private baseline = 0;
  private results: SpeechResultListLike = { length: 0 };
  private restartTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly lang: string,
    private readonly onText: (turnText: string) => void,
    private readonly onError: (e: Error) => void,
  ) {}

  start(): void {
    if (this.running) return;
    const Ctor = ctor();
    if (!Ctor) throw new Error('Speech recognition is not supported in this browser.');
    this.running = true;
    this.open(Ctor);
  }

  stop(): void {
    this.running = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const rec = this.rec;
    this.rec = null;
    if (rec) {
      rec.onresult = rec.onerror = rec.onend = null;
      try {
        rec.abort();
      } catch {
        /* already stopped */
      }
    }
  }

  /** Forget everything heard so far (new turn). The in-progress phrase, if any, is kept. */
  resetTurn(): void {
    let finals = 0;
    while (finals < this.results.length && this.results[finals].isFinal) finals++;
    this.baseline = finals;
  }

  private open(Ctor: RecognitionCtor): void {
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = this.lang;
    this.baseline = 0;
    this.results = { length: 0 };
    rec.onresult = (ev) => {
      this.results = ev.results;
      const parts: string[] = [];
      for (let i = this.baseline; i < ev.results.length; i++) parts.push(ev.results[i][0]?.transcript ?? '');
      this.onText(parts.join(' ').replace(/\s+/g, ' ').trim());
    };
    rec.onerror = (ev) => {
      dbg('browser-stt', 'error', ev.error);
      if (FATAL_ERRORS.has(ev.error)) {
        this.running = false;
        this.onError(new Error(`Speech recognition error: ${ev.error}`));
      }
    };
    rec.onend = () => {
      // Chrome ends sessions on its own (silence, ~60s); restart while we should be listening.
      if (!this.running) return;
      this.restartTimer = setTimeout(() => this.running && this.open(Ctor), RESTART_DELAY_MS);
    };
    this.rec = rec;
    try {
      rec.start();
    } catch (e) {
      this.running = false;
      this.onError(e instanceof Error ? e : new Error(String(e)));
    }
  }
}
