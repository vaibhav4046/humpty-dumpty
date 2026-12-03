import type { HfProgressEvent } from '../progress';

export type WhisperRequest =
  | { type: 'init'; preferWebGpu: boolean }
  | { type: 'transcribe'; id: number; audio: Float32Array };

export type WhisperResponse =
  | { type: 'progress'; event: HfProgressEvent }
  | { type: 'ready'; device: 'webgpu' | 'wasm'; model: string }
  | { type: 'result'; id: number; text: string }
  | { type: 'notice'; message: string }
  | { type: 'error'; id?: number; message: string };
