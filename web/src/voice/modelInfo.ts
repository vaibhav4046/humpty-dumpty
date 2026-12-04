/**
 * Download sizes shown in the "first use downloads N MB" notice. Measured from the Hugging Face file listing
 * (api/models/<id>/tree/main/onnx) and from web/public/vad on 2026-12-04; they are the files the workers request:
 *   Whisper WASM   Xenova/whisper-tiny.en         encoder q8 9.7 + merged decoder q8 29.3
 *   Whisper WebGPU onnx-community/whisper-base.en encoder fp32 78.6 + merged decoder q4 117.9
 *   Kokoro WASM    onnx-community/Kokoro-82M      model_quantized (q8) 88.1 + one voice 0.5
 *   Kokoro WebGPU  same repo                      model.onnx (fp32) 310.5 + one voice 0.5
 * Runtime files come from this site, not Hugging Face: Silero VAD 2.3 + wasm 14.8, onnxruntime for Whisper 26.9,
 * onnxruntime for Kokoro 11.1 (21.6 for the WebGPU build). The VAD files are fetched whenever the mic is used.
 */
export const MODEL_MB = {
  whisperWasm: 39,
  whisperGpu: 197,
  kokoroWasm: 89,
  kokoroGpu: 311,
} as const;

export interface DownloadEstimate {
  /** Model weights from huggingface.co. */
  modelsMb: number;
  /** wasm / onnx runtime files from this site. */
  runtimeMb: number;
}

export interface DownloadChoice {
  /** On-device Whisper for hearing. */
  whisper: boolean;
  /** On-device Kokoro for the voice. */
  kokoro: boolean;
  /** GPU opt-in (larger models). */
  gpu: boolean;
}

/** VAD (17 MB) is always part of a local-hearing session; Whisper adds its ORT build, Kokoro adds its own. */
const VAD_RUNTIME_MB = 17;
const WHISPER_ORT_MB = 27;

export function estimateDownload({ whisper, kokoro, gpu }: DownloadChoice): DownloadEstimate {
  const kokoroOrt = gpu ? 22 : 11;
  return {
    modelsMb: (whisper ? (gpu ? MODEL_MB.whisperGpu : MODEL_MB.whisperWasm) : 0) + (kokoro ? (gpu ? MODEL_MB.kokoroGpu : MODEL_MB.kokoroWasm) : 0),
    runtimeMb: VAD_RUNTIME_MB + (whisper ? WHISPER_ORT_MB : 0) + (kokoro ? kokoroOrt : 0),
  };
}

/** True when the browser exposes a usable WebGPU adapter (the same test the workers use). */
export async function detectWebGpu(): Promise<boolean> {
  const gpu = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}
