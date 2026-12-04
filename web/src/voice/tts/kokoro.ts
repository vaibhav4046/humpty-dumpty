/** Kokoro TTS: worker host + AudioContext playback backend with a level meter for lip-sync. */
import { LevelMeter } from '../mic';
import { gpuOptIn } from '../prefs';
import { ProgressAggregator } from '../progress';
import type { TtsBackend } from './pipeline';
import type { KokoroRequest, KokoroResponse } from './protocol';

interface Pending {
  resolve(buf: AudioBuffer): void;
  reject(e: Error): void;
}

const voiceFor = (lang: string): string => (/^en-gb/i.test(lang) ? 'bf_emma' : 'af_heart');

export class KokoroTts implements TtsBackend<AudioBuffer> {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private onReady: (() => void) | null = null;
  private onLoadError: ((e: Error) => void) | null = null;
  private loaded = false;
  private source: AudioBufferSourceNode | null = null;
  private readonly meter: LevelMeter;
  private readonly voice: string;
  /** Which backend the worker ended up on (set when ready). */
  device: 'webgpu' | 'wasm' = 'wasm';
  onNotice: (message: string) => void = () => undefined;

  constructor(
    private readonly context: AudioContext,
    lang: string,
    onSpeakLevel: (v: number) => void,
  ) {
    this.voice = voiceFor(lang);
    this.meter = new LevelMeter(context, onSpeakLevel);
    this.meter.input.connect(context.destination);
  }

  load(onProgress: (pct: number) => void): Promise<void> {
    if (this.worker) return Promise.reject(new Error('KokoroTts already loading'));
    const worker = new Worker(new URL('./kokoro.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    const progress = new ProgressAggregator(onProgress);
    worker.onmessage = (ev: MessageEvent<KokoroResponse>) => this.handle(ev.data, progress);
    worker.onerror = (ev) => this.fail(new Error(ev.message || 'Kokoro worker crashed'));
    return new Promise<void>((resolve, reject) => {
      this.onReady = () => {
        progress.finish();
        resolve();
      };
      this.onLoadError = reject;
      this.post({ type: 'init', preferWebGpu: gpuOptIn() && typeof navigator !== 'undefined' && 'gpu' in navigator });
    });
  }

  prepare(sentence: string, signal: AbortSignal): Promise<AudioBuffer> {
    if (!this.worker || !this.loaded) return Promise.reject(new Error('Kokoro is not ready'));
    const id = this.nextId++;
    return new Promise<AudioBuffer>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      signal.addEventListener('abort', () => this.settle(id, (p) => p.reject(new Error('aborted'))), { once: true });
      this.post({ type: 'synth', id, text: sentence, voice: this.voice, speed: 1 });
    });
  }

  play(buffer: AudioBuffer, signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      const src = this.context.createBufferSource();
      src.buffer = buffer;
      src.connect(this.meter.input);
      this.source = src;
      this.meter.start();
      const finish = () => {
        signal.removeEventListener('abort', onAbort);
        src.onended = null;
        if (this.source === src) this.source = null;
        this.meter.stop(); // mouth closes between sentences
        resolve();
      };
      const onAbort = () => {
        try {
          src.stop();
        } catch {
          /* not started */
        }
        finish();
      };
      src.onended = finish;
      signal.addEventListener('abort', onAbort, { once: true });
      src.start();
    });
  }

  stop(): void {
    const src = this.source;
    this.source = null;
    try {
      src?.stop(); // fires onended, which settles the play() promise
    } catch {
      /* not started */
    }
    this.meter.stop();
  }

  dispose(): void {
    this.stop();
    this.meter.dispose();
    this.worker?.terminate();
    this.worker = null;
    this.loaded = false;
    this.fail(new Error('Kokoro stopped'));
  }

  private post(msg: KokoroRequest): void {
    this.worker?.postMessage(msg);
  }

  private handle(msg: KokoroResponse, progress: ProgressAggregator): void {
    switch (msg.type) {
      case 'progress':
        progress.update(msg.event);
        break;
      case 'ready':
        this.loaded = true;
        this.device = msg.device;
        this.onReady?.();
        this.onReady = this.onLoadError = null;
        break;
      case 'notice':
        this.onNotice(msg.message);
        break;
      case 'audio': {
        const buf = this.context.createBuffer(1, msg.samples.length, msg.sampleRate);
        buf.copyToChannel(msg.samples as Float32Array<ArrayBuffer>, 0);
        this.settle(msg.id, (p) => p.resolve(buf));
        break;
      }
      case 'error':
        if (msg.id !== undefined) this.settle(msg.id, (p) => p.reject(new Error(msg.message)));
        else this.fail(new Error(msg.message));
        break;
    }
  }

  private settle(id: number, f: (p: Pending) => void): void {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    f(p);
  }

  private fail(e: Error): void {
    this.onLoadError?.(e);
    this.onReady = this.onLoadError = null;
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }
}
