/// <reference lib="webworker" />
/**
 * Kokoro-82M TTS worker (kokoro-js). WebGPU (fp32) when available, else WASM (q8).
 * kokoro-js bundles its own transformers.js + onnxruntime-web, so it gets its own local wasm directory.
 */
import { KokoroTTS, env } from 'kokoro-js';
import { KOKORO_ORT_BASE, absoluteUrl } from '../assets';
import type { KokoroRequest, KokoroResponse } from './protocol';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

interface WorkerScope {
  postMessage(message: KokoroResponse, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<KokoroRequest>) => void) | null;
}
const ctx = self as unknown as WorkerScope;
const post = (m: KokoroResponse, transfer?: Transferable[]): void => ctx.postMessage(m, transfer);
const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

env.wasmPaths = absoluteUrl(KOKORO_ORT_BASE);

type Voice = NonNullable<NonNullable<Parameters<KokoroTTS['generate']>[1]>['voice']>;

let tts: KokoroTTS | null = null;
let queue: Promise<void> = Promise.resolve();

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

async function init(preferWebGpu: boolean): Promise<void> {
  const progress_callback = (event: { status: string }) => post({ type: 'progress', event });
  if (preferWebGpu && (await hasWebGpu())) {
    try {
      tts = await KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'fp32', device: 'webgpu', progress_callback });
      return post({ type: 'ready', device: 'webgpu' });
    } catch (e) {
      post({ type: 'notice', message: `WebGPU Kokoro failed (${errMessage(e)}); using WASM.` });
    }
  }
  tts = await KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'wasm', progress_callback });
  post({ type: 'ready', device: 'wasm' });
}

async function synth(id: number, text: string, voice: string, speed: number): Promise<void> {
  try {
    if (!tts) throw new Error('Kokoro is not loaded');
    const out = await tts.generate(text, { voice: voice as Voice, speed });
    // slice() so the transferred buffer is exactly this clip's samples
    const samples = out.audio.slice();
    post({ type: 'audio', id, samples, sampleRate: out.sampling_rate }, [samples.buffer]);
  } catch (e) {
    post({ type: 'error', id, message: errMessage(e) });
  }
}

ctx.onmessage = (ev) => {
  const msg = ev.data;
  queue = queue.then(() =>
    msg.type === 'init'
      ? init(msg.preferWebGpu).catch((e: unknown) => post({ type: 'error', message: errMessage(e) }))
      : synth(msg.id, msg.text, msg.voice, msg.speed),
  );
};
