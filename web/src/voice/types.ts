/** Public voice contract (see docs/ARCHITECTURE.md). */
export type VoiceState = 'idle' | 'loading' | 'listening' | 'user_speaking' | 'thinking' | 'agent_speaking';

export interface VoiceOptions {
  stt: 'whisper' | 'browser';
  tts: 'browser' | 'kokoro';
  lang?: string;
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
  onError(e: Error): void;
}

/** What the agent last asked, so the endpointing policy can shorten waits for short answers. */
export type AnswerExpectation = 'yesno' | 'open';
