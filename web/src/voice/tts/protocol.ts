import type { HfProgressEvent } from '../progress';

export type KokoroRequest =
  | { type: 'init'; preferWebGpu: boolean }
  | { type: 'synth'; id: number; text: string; voice: string; speed: number };

export type KokoroResponse =
  | { type: 'progress'; event: HfProgressEvent }
  | { type: 'ready'; device: 'webgpu' | 'wasm' }
  | { type: 'notice'; message: string }
  | { type: 'audio'; id: number; samples: Float32Array; sampleRate: number }
  | { type: 'error'; id?: number; message: string };
