/** Host side of the Whisper worker: load with progress, transcribe VAD segments, clean teardown. */
import { ProgressAggregator } from '../progress';
import { dbg } from '../logger';
import { gpuOptIn } from '../prefs';
import type { WhisperRequest, WhisperResponse } from './protocol';

export interface WhisperInfo {
  device: 'webgpu' | 'wasm';
  model: string;
}

interface Pending {
  resolve(text: string): void;
  reject(e: Error): void;
}

export class WhisperStt {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private onReady: ((info: WhisperInfo) => void) | null = null;
  private onLoadError: ((e: Error) => void) | null = null;
  private loaded = false;
  info: WhisperInfo | null = null;
  /** Non-fatal worker messages (e.g. WebGPU fell back to WASM). */
  onNotice: (message: string) => void = () => undefined;

  load(onProgress: (pct: number) => void): Promise<WhisperInfo> {
    if (this.worker) return Promise.reject(new Error('WhisperStt already loading'));
    const worker = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    const progress = new ProgressAggregator(onProgress);
    worker.onmessage = (ev: MessageEvent<WhisperResponse>) => this.handle(ev.data, progress);
    worker.onerror = (ev) => this.fail(new Error(ev.message || 'Whisper worker crashed'));
    return new Promise<WhisperInfo>((resolve, reject) => {
      this.onReady = (info) => {
        progress.finish();
        resolve(info);
      };
      this.onLoadError = reject;
      const preferWebGpu = gpuOptIn() && typeof navigator !== 'undefined' && 'gpu' in navigator;
      this.post({ type: 'init', preferWebGpu });
    });
  }

  transcribe(audio: Float32Array): Promise<string> {
    if (!this.worker || !this.loaded) return Promise.reject(new Error('Whisper is not ready'));
    const id = this.nextId++;
    const copy = audio.slice(); // transferring would detach the caller's buffer
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.post({ type: 'transcribe', id, audio: copy }, [copy.buffer]);
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.loaded = false;
    this.fail(new Error('Whisper stopped'));
  }

  private post(msg: WhisperRequest, transfer: Transferable[] = []): void {
    this.worker?.postMessage(msg, transfer);
  }

  private handle(msg: WhisperResponse, progress: ProgressAggregator): void {
    switch (msg.type) {
      case 'progress':
        progress.update(msg.event);
        break;
      case 'ready':
        this.loaded = true;
        this.info = { device: msg.device, model: msg.model };
        dbg('whisper', 'ready', this.info);
        this.onReady?.(this.info);
        this.onReady = null;
        this.onLoadError = null;
        break;
      case 'result':
        this.settle(msg.id, (p) => p.resolve(msg.text));
        break;
      case 'notice':
        this.onNotice(msg.message);
        break;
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
    this.onLoadError = null;
    this.onReady = null;
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }
}
