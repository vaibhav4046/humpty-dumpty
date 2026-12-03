/// <reference lib="webworker" />
/**
 * Whisper STT worker (@huggingface/transformers). Runs the model off the UI thread.
 * Tries WebGPU first when the page says it is available, falls back to WASM (also on a WebGPU runtime error).
 */
import { pipeline, env } from '@huggingface/transformers';
import { HF_ORT_BASE, absoluteUrl } from '../assets';
import type { WhisperRequest, WhisperResponse } from './protocol';

/** WASM: small + quantized, proven in Node (see voice-lab/stt-node-check.mjs). */
const WASM_MODEL = { id: 'Xenova/whisper-tiny.en', dtype: 'q8' } as const;
/** WebGPU: bigger and more accurate. dtype split is the usual recommendation; unverified here. */
const WEBGPU_MODEL = {
  id: 'onnx-community/whisper-base.en',
  dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
} as const;

type Asr = Awaited<ReturnType<typeof loadPipeline>>;

interface WorkerScope {
  postMessage(message: WhisperResponse, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WhisperRequest>) => void) | null;
}
const ctx = self as unknown as WorkerScope;

env.allowLocalModels = false;
const onnxWasm = env.backends.onnx.wasm;
if (onnxWasm) {
  onnxWasm.wasmPaths = {
    mjs: absoluteUrl(`${HF_ORT_BASE}ort-wasm-simd-threaded.asyncify.mjs`),
    wasm: absoluteUrl(`${HF_ORT_BASE}ort-wasm-simd-threaded.asyncify.wasm`),
  };
}

let asr: Asr | null = null;
let device: 'webgpu' | 'wasm' = 'wasm';
let modelId: string = WASM_MODEL.id;
let queue: Promise<void> = Promise.resolve();

const post = (m: WhisperResponse, transfer?: Transferable[]): void => ctx.postMessage(m, transfer);
const errMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function loadPipeline(useGpu: boolean) {
  const progress_callback = (event: { status: string }) => post({ type: 'progress', event });
  return useGpu
    ? pipeline('automatic-speech-recognition', WEBGPU_MODEL.id, {
        device: 'webgpu',
        dtype: WEBGPU_MODEL.dtype,
        progress_callback,
      })
    : pipeline('automatic-speech-recognition', WASM_MODEL.id, {
        device: 'wasm',
        dtype: WASM_MODEL.dtype,
        progress_callback,
      });
}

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
  if (preferWebGpu && (await hasWebGpu())) {
    try {
      asr = await loadPipeline(true);
      device = 'webgpu';
      modelId = WEBGPU_MODEL.id;
      return post({ type: 'ready', device, model: modelId });
    } catch (e) {
      post({ type: 'notice', message: `WebGPU Whisper failed (${errMessage(e)}); using WASM.` });
    }
  }
  asr = await loadPipeline(false);
  device = 'wasm';
  modelId = WASM_MODEL.id;
  post({ type: 'ready', device, model: modelId });
}

async function run(audio: Float32Array): Promise<string> {
  if (!asr) throw new Error('Whisper is not loaded');
  const out = await asr(audio, { chunk_length_s: 30 });
  return out.text.trim();
}

async function transcribe(id: number, audio: Float32Array): Promise<void> {
  try {
    post({ type: 'result', id, text: await run(audio) });
  } catch (e) {
    if (device !== 'webgpu') return post({ type: 'error', id, message: errMessage(e) });
    // WebGPU can fail at run time (unsupported op, device lost): rebuild on WASM and retry once.
    try {
      asr = await loadPipeline(false);
      device = 'wasm';
      modelId = WASM_MODEL.id;
      post({ type: 'ready', device, model: modelId });
      post({ type: 'result', id, text: await run(audio) });
    } catch (e2) {
      post({ type: 'error', id, message: errMessage(e2) });
    }
  }
}

ctx.onmessage = (ev) => {
  const msg = ev.data;
  // Serialize: one model, one request at a time, in order.
  queue = queue.then(() =>
    msg.type === 'init'
      ? init(msg.preferWebGpu).catch((e: unknown) => post({ type: 'error', message: errMessage(e) }))
      : transcribe(msg.id, msg.audio),
  );
};
