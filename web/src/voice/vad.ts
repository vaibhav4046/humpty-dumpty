/** Silero VAD (v5) via @ricky0123/vad-web, with every runtime asset served from /vad (no CDN). */
import type { MicSession } from './mic';
import { VAD_ASSET_BASE } from './assets';

/**
 * Tuning. redemptionMs is deliberately short: the VAD only segments speech into clauses, the TurnDetector
 * decides when the whole turn is over. Raise positiveSpeechThreshold in noisy rooms.
 */
export const VAD_TUNING = {
  positiveSpeechThreshold: 0.5,
  negativeSpeechThreshold: 0.35,
  redemptionMs: 320,
  preSpeechPadMs: 300,
  minSpeechMs: 200,
} as const;

export interface VadHandlers {
  onSpeechStart(): void;
  onSpeechRealStart(): void;
  /** 16 kHz mono Float32 audio of the finished speech segment. */
  onSpeechEnd(audio: Float32Array): void;
  /** Speech started but was shorter than minSpeechMs. */
  onMisfire(): void;
}

export interface VadHandle {
  start(): Promise<void>;
  destroy(): Promise<void>;
}

export async function createVad(session: MicSession, handlers: VadHandlers): Promise<VadHandle> {
  const { MicVAD } = await import('@ricky0123/vad-web');
  const vad = await MicVAD.new({
    ...VAD_TUNING,
    model: 'v5',
    baseAssetPath: VAD_ASSET_BASE,
    onnxWASMBasePath: VAD_ASSET_BASE,
    audioContext: session.context,
    startOnLoad: false,
    // The engine owns the mic stream (shared with the level meter); the VAD must never stop its tracks.
    getStream: async () => session.stream,
    pauseStream: async () => undefined,
    resumeStream: async () => session.stream,
    onSpeechStart: handlers.onSpeechStart,
    onSpeechRealStart: handlers.onSpeechRealStart,
    onSpeechEnd: handlers.onSpeechEnd,
    onVADMisfire: handlers.onMisfire,
  });
  return {
    start: () => vad.start(),
    destroy: () => vad.destroy(),
  };
}
