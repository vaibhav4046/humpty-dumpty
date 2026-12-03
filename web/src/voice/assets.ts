/** Where the locally served runtime assets live (see scripts/copy-voice-assets.mjs). */
const BASE: string = import.meta.env?.BASE_URL ?? '/';

export const VAD_ASSET_BASE = `${BASE}vad/`;
/** onnxruntime-web wasm matching @huggingface/transformers (Whisper). */
export const HF_ORT_BASE = `${BASE}vad/ort-hf/`;
/** onnxruntime-web wasm matching the transformers copy bundled in kokoro-js. */
export const KOKORO_ORT_BASE = `${BASE}vad/ort-kokoro/`;

/** Resolve an asset path to an absolute URL (workers have no document base). */
export function absoluteUrl(path: string): string {
  return new URL(path, self.location.href).href;
}
