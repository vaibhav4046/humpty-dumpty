/** Microphone capture, shared AudioContext and RMS level meters. Browser only. */

export interface MicSession {
  stream: MediaStream;
  /** The engine's AudioContext (the mic does not own it). */
  context: AudioContext;
  /** True when the browser reports echo cancellation is actually active on the track. */
  aec: boolean;
  /** Mute or unmute the capture (push-to-talk). A muted track delivers silence. */
  setMuted(muted: boolean): void;
  /** Stop the tracks. Idempotent. */
  close(): void;
}

const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
};

/** Ask for the microphone and wire it to `context`. Rejects with the browser's own DOMException (see errors.ts). */
export async function openMic(context: AudioContext): Promise<MicSession> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no microphone access (getUserMedia).');
  const stream = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
  const aec = stream.getAudioTracks()[0]?.getSettings().echoCancellation === true;
  let closed = false;
  return {
    stream,
    context,
    aec,
    setMuted(muted) {
      stream.getAudioTracks().forEach((t) => (t.enabled = !muted));
    },
    close() {
      if (closed) return;
      closed = true;
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

const LEVEL_GAIN = 4; // speech RMS is typically 0.05-0.25
const LEVEL_EMIT_DELTA = 0.02;
const LEVEL_INTERVAL_MS = 33;

/** Polls an AnalyserNode and reports a smoothed 0..1 RMS level (attack fast, release slower). */
export class LevelMeter {
  private readonly analyser: AnalyserNode;
  private readonly buf: Float32Array<ArrayBuffer>;
  private timer: ReturnType<typeof setInterval> | null = null;
  private level = 0;
  private lastEmitted = -1;

  constructor(
    context: AudioContext,
    private readonly onLevel: (v: number) => void,
  ) {
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.buf = new Float32Array(this.analyser.fftSize);
  }

  /** Connect a source to meter (does not route it to the speakers). */
  get input(): AudioNode {
    return this.analyser;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.sample(), LEVEL_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.level = 0;
    this.emit(0);
  }

  /** Stop and detach from the graph. */
  dispose(): void {
    this.stop();
    this.analyser.disconnect();
  }

  private sample(): void {
    this.analyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) sum += v * v;
    const target = Math.min(1, Math.sqrt(sum / this.buf.length) * LEVEL_GAIN);
    this.level = target > this.level ? target : this.level * 0.8 + target * 0.2;
    this.emit(this.level);
  }

  private emit(v: number): void {
    if (Math.abs(v - this.lastEmitted) < LEVEL_EMIT_DELTA && v !== 0) return;
    this.lastEmitted = v;
    this.onLevel(v);
  }
}
