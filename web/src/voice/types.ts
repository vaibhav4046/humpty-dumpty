/** Public voice contract (see docs/ARCHITECTURE.md). */
export type VoiceState = 'idle' | 'loading' | 'listening' | 'user_speaking' | 'thinking' | 'agent_speaking';

/**
 * stt 'whisper' = in-browser Whisper, falling back to the browser SpeechRecognition, then to no listening.
 * stt 'browser' = the browser SpeechRecognition only.
 * tts 'kokoro' = in-browser Kokoro, falling back to speechSynthesis, then to text only.
 */
export interface VoiceOptions {
  stt: 'whisper' | 'browser';
  tts: 'browser' | 'kokoro';
  lang?: string;
}

export type VoiceErrorKind =
  | 'mic-denied'
  | 'mic-missing'
  | 'mic-busy'
  | 'mic-unsupported'
  | 'insecure-context'
  | 'offline'
  | 'model-load'
  | 'no-webgpu'
  | 'no-stt'
  | 'no-tts'
  | 'audio'
  | 'unknown';

/** A non-fatal problem or fallback, written for the end user. */
export interface VoiceNotice {
  level: 'info' | 'warn';
  kind: VoiceErrorKind;
  message: string;
}

/** What the engine actually ended up using after fallbacks. */
export interface VoiceCapabilities {
  /** Mic + speech recognition + VAD are all live. False means "replies are spoken, you type". */
  listening: boolean;
  stt: 'whisper-webgpu' | 'whisper-wasm' | 'browser' | 'none';
  tts: 'kokoro-webgpu' | 'kokoro-wasm' | 'browser' | 'none';
  /** Echo cancellation confirmed on the mic track. */
  aec: boolean;
}

export interface VoiceEvents {
  onState(s: VoiceState): void;
  /** Best-effort live text of the turn in progress. */
  onInterim?(text: string): void;
  /** Final text of one completed user turn. */
  onTranscript(text: string): void;
  /** 0..1 mic RMS level. */
  onMicLevel?(v: number): void;
  /** 0..1 agent speech level (drives the sprite mouth). */
  onSpeakLevel?(v: number): void;
  /** Model downloads: label + 0..100. */
  onProgress?(label: string, pct: number): void;
  /** Non-fatal problem or fallback. When omitted, notices are delivered through onError. */
  onNotice?(n: VoiceNotice): void;
  /** Set once start() finishes, describing what is live. */
  onCapabilities?(c: VoiceCapabilities): void;
  /** Unexpected failure (start() rejects too). */
  onError(e: Error): void;
}

/** What the agent last asked, so the endpointing policy can shorten waits for short answers. */
export type AnswerExpectation = 'yesno' | 'open';
