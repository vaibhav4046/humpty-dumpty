/**
 * speechSynthesis backend. We cannot read its audio, so the "speak level" is synthesized: it pulses on word
 * boundary events and decays in between, which is enough to drive a sprite mouth.
 */
import type { TtsBackend } from './pipeline';

const VOICES_WAIT_MS = 1000;
const DECAY_INTERVAL_MS = 50;
const SPEAKING_FLOOR = 0.3;

export const isBrowserTtsSupported = (): boolean => typeof speechSynthesis !== 'undefined';

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      speechSynthesis.removeEventListener('voiceschanged', done);
      clearTimeout(t);
      resolve(speechSynthesis.getVoices());
    };
    const t = setTimeout(done, VOICES_WAIT_MS);
    speechSynthesis.addEventListener('voiceschanged', done);
  });
}

/** Prefer a local voice in the requested language (local = audio text never leaves the device). */
export function pickVoice(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | undefined {
  const exact = voices.filter((v) => v.lang.toLowerCase() === lang.toLowerCase());
  const loose = voices.filter((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
  const pool = exact.length ? exact : loose;
  return pool.find((v) => v.localService) ?? pool[0];
}

export class BrowserTts implements TtsBackend<SpeechSynthesisUtterance> {
  private level = 0;
  private decay: ReturnType<typeof setInterval> | null = null;
  private voice: SpeechSynthesisVoice | undefined;
  private voiceReady: Promise<void> | null = null;

  constructor(
    private readonly lang: string,
    private readonly onSpeakLevel: (v: number) => void,
  ) {}

  async prepare(sentence: string): Promise<SpeechSynthesisUtterance> {
    this.voiceReady ??= loadVoices().then((v) => {
      this.voice = pickVoice(v, this.lang);
    });
    await this.voiceReady;
    const u = new SpeechSynthesisUtterance(sentence);
    u.lang = this.lang;
    if (this.voice) u.voice = this.voice;
    return u;
  }

  play(u: SpeechSynthesisUtterance, signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      const finish = () => {
        signal.removeEventListener('abort', onAbort);
        this.setLevel(0);
        resolve();
      };
      const onAbort = () => {
        speechSynthesis.cancel();
        finish();
      };
      u.onstart = () => this.setLevel(SPEAKING_FLOOR);
      u.onboundary = () => this.setLevel(0.55 + Math.random() * 0.45);
      u.onend = finish;
      u.onerror = finish; // includes 'interrupted' / 'canceled' after cancel()
      signal.addEventListener('abort', onAbort, { once: true });
      this.startDecay();
      speechSynthesis.speak(u);
    });
  }

  stop(): void {
    speechSynthesis.cancel();
    this.setLevel(0);
  }

  dispose(): void {
    this.stop();
    if (this.decay) clearInterval(this.decay);
    this.decay = null;
  }

  private startDecay(): void {
    if (this.decay) return;
    this.decay = setInterval(() => {
      if (this.level > SPEAKING_FLOOR) this.setLevel(Math.max(SPEAKING_FLOOR, this.level * 0.82));
    }, DECAY_INTERVAL_MS);
  }

  private setLevel(v: number): void {
    if (v === this.level) return;
    this.level = v;
    this.onSpeakLevel(v);
  }
}
