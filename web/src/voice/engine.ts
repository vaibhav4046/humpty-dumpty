/**
 * VoiceEngine: private, in-browser, real-time voice loop.
 *   mic -> Silero VAD -> (Whisper | Web Speech) -> TurnDetector/state machine -> onTranscript
 *   speak() -> sentence pipeline -> (Kokoro | speechSynthesis), with barge-in.
 * The decision logic lives in VoiceStateMachine; this class only wires browser resources to it.
 *
 * Degradation instead of failure: no mic, no speech recognition or no speech output each become a notice and the
 * rest keeps working (down to plain text). start() only rejects for unexpected errors.
 */
import { requestPersistence } from './cache';
import { describeMicError, makeNotice } from './errors';
import { cleanTranscript, looksLikeYesNoQuestion } from './linguistics';
import { LevelMeter, openMic, type MicSession } from './mic';
import { dbg } from './logger';
import { LatencyRecorder, voiceMetrics } from './metrics';
import { VoiceStateMachine } from './stateMachine';
import { TurnDetector, type EndpointingPolicy } from './turnDetector';
import { createVad, VAD_TUNING, type VadHandle } from './vad';
import { loadStt, loadTts, type LoadIo, type Speaker, type SttSetup } from './engineLoaders';
import type { VoiceCapabilities, VoiceEvents, VoiceNotice, VoiceOptions, VoiceState } from './types';

const DEFAULT_LANG = 'en-US';
// Without confirmed echo cancellation, be slower to believe "the user is talking over the agent".
const BARGE_IN_AEC = { echoGuardMs: 60, bargeInSustainMs: 250 };
const BARGE_IN_NO_AEC = { echoGuardMs: 150, bargeInSustainMs: 400 };

class StartAborted extends Error {}

interface Run {
  dead: boolean;
  machine: VoiceStateMachine;
  context: AudioContext | null;
  mic: MicSession | null;
  micMeter: LevelMeter | null;
  vad: VadHandle | null;
  stt: SttSetup | null;
  speaker: Speaker | null;
}

const toError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

export class VoiceEngine {
  private run: Run | null = null;
  private starting: Promise<void> | null = null;
  private muted = false;

  constructor(
    private readonly opts: VoiceOptions,
    private readonly events: VoiceEvents,
    private readonly policy: EndpointingPolicy = new TurnDetector(),
    private readonly metrics: LatencyRecorder = voiceMetrics,
  ) {}

  get state(): VoiceState {
    return this.run?.machine.state ?? 'idle';
  }

  /** Mic + VAD + model loading. Idempotent. */
  start(): Promise<void> {
    if (this.run) return this.starting ?? Promise.resolve();
    const run: Run = {
      dead: false,
      machine: this.createMachine(),
      context: null,
      mic: null,
      micMeter: null,
      vad: null,
      stt: null,
      speaker: null,
    };
    this.run = run;
    const starting = this.boot(run).then(
      () => {
        if (this.run === run) this.starting = null;
      },
      (e: unknown) => {
        this.teardown(run);
        if (this.run === run) {
          this.run = null;
          this.starting = null;
        }
        if (e instanceof StartAborted) return;
        this.events.onError(toError(e));
        throw e;
      },
    );
    this.starting = starting;
    return starting;
  }

  /** Release the mic, workers and audio. Idempotent. */
  stop(): void {
    const run = this.run;
    if (!run) return;
    this.run = null;
    this.starting = null;
    this.teardown(run);
  }

  /**
   * Speak text, or a token stream (spoken sentence by sentence as it arrives). Resolves when done or cut off.
   * With no speech output available (see capabilities) the text is consumed silently.
   */
  async speak(text: string | AsyncIterable<string>): Promise<void> {
    if (this.starting) await this.starting;
    const run = this.run;
    if (!run) throw new Error('VoiceEngine is not started');
    const input = typeof text === 'string' ? this.tapText(run, text) : this.tapStream(run, text);
    if (!run.speaker) {
      if (typeof input !== 'string') for await (const chunk of input) void chunk;
      return;
    }
    try {
      await run.speaker.speak(input);
    } catch (e) {
      if (!run.dead) this.events.onError(toError(e));
      throw e;
    }
  }

  /** Stop talking now and drop everything queued. */
  interrupt(): void {
    this.run?.speaker?.cancel();
  }

  setThinking(on: boolean): void {
    this.run?.machine.setThinking(on);
  }

  /** Push-to-talk: while muted the mic delivers silence, so nothing is heard or interrupted. Survives restarts of the engine. */
  setMicMuted(muted: boolean): void {
    this.muted = muted;
    this.run?.mic?.setMuted(muted);
  }

  // ---- internals -------------------------------------------------------------------------------
  private get lang(): string {
    return this.opts.lang ?? DEFAULT_LANG;
  }

  private createMachine(): VoiceStateMachine {
    return new VoiceStateMachine(
      {
        onState: (s) => this.events.onState(s),
        onInterim: (t) => this.events.onInterim?.(t),
        onTranscript: (t) => {
          this.metrics.transcript(t);
          this.events.onTranscript(t);
        },
        interruptAgent: () => {
          this.interrupt();
          this.metrics.bargeInStopped();
        },
        onTurnReset: () => this.run?.stt?.browser?.resetTurn(),
      },
      this.policy,
      { redemptionMs: VAD_TUNING.redemptionMs },
    );
  }

  private alive(run: Run): void {
    if (run.dead) throw new StartAborted();
  }

  private emitNotice(run: Run, n: VoiceNotice): void {
    if (run.dead) return;
    if (this.events.onNotice) this.events.onNotice(n);
    else this.events.onError(new Error(n.message));
  }

  private async boot(run: Run): Promise<void> {
    const { machine } = run;
    const progress = (label: string, pct: number) => !run.dead && this.events.onProgress?.(label, pct);
    const io: LoadIo = { progress, notice: (n) => this.emitNotice(run, n) };
    machine.begin();

    // Created synchronously inside the click that called start(), so the browser lets it play audio later.
    const context = new AudioContext();
    run.context = context;
    if (context.state === 'suspended') await context.resume().catch(() => undefined);

    progress('Microphone', 0);
    let mic: MicSession | null = null;
    try {
      mic = await openMic(context);
    } catch (e) {
      this.alive(run);
      io.notice(describeMicError(e));
    }
    if (mic) {
      run.mic = mic;
      this.alive(run);
      mic.setMuted(this.muted);
      machine.setConfig(mic.aec ? BARGE_IN_AEC : BARGE_IN_NO_AEC);
      dbg('engine', 'mic ready, aec =', mic.aec);
      const meter = new LevelMeter(context, (v) => this.events.onMicLevel?.(v));
      context.createMediaStreamSource(mic.stream).connect(meter.input);
      meter.start();
      run.micMeter = meter;
    }
    progress('Microphone', 100);

    this.alive(run);

    const speakLevel = (v: number) => !run.dead && this.events.onSpeakLevel?.(v);
    const hooks = {
      onStart: () => {
        if (!machine.canAgentSpeak()) return false;
        machine.agentSpeechStart();
        this.metrics.outputLatencyMs = outputLatencyMs(context);
        this.metrics.firstAudio();
        return true;
      },
      onIdle: () => machine.agentSpeechEnd(),
    };
    // Every loader resolves (to null when unavailable) so a failure cannot leave siblings running into a torn-down run.
    const [vad, stt, speaker] = await Promise.all([
      mic
        ? createVad(mic, this.vadHandlers(run)).catch((e: unknown) => {
            io.notice(makeNotice('warn', 'audio', `Voice activity detection could not start (${toError(e).message}), so type your answers. Replies are still spoken.`));
            return null;
          })
        : Promise.resolve(null),
      mic ? loadStt(this.opts.stt, this.lang, io, (t) => machine.setLiveText(t), (e) => io.notice(makeNotice('warn', 'no-stt', e.message))) : Promise.resolve(null),
      loadTts(this.opts.tts, context, this.lang, hooks, speakLevel, io),
    ]);
    run.vad = vad;
    run.stt = stt;
    run.speaker = speaker;
    this.alive(run);

    // Listening needs all three halves; a lone VAD or STT is dead weight.
    if (!vad || !stt) {
      if (vad) void vad.destroy().catch(() => undefined);
      stt?.whisper?.dispose();
      stt?.browser?.stop();
      run.vad = run.stt = null;
      run.micMeter?.dispose();
      run.micMeter = null;
      run.mic?.close();
      run.mic = null;
    }
    progress('Voice activity model', 100);
    if (run.vad) await run.vad.start();
    this.alive(run);
    run.stt?.browser?.start();

    const listening = run.vad !== null && run.stt !== null;
    const caps: VoiceCapabilities = {
      listening,
      stt: run.stt?.label ?? 'none',
      tts: run.speaker?.label ?? 'none',
      aec: run.mic?.aec ?? false,
    };
    this.metrics.setTags({ stt: caps.stt, tts: caps.tts });
    this.events.onCapabilities?.(caps);
    if (run.stt?.whisper || run.speaker?.label.startsWith('kokoro')) void requestPersistence();
    machine.ready();
  }

  private vadHandlers(run: Run) {
    const { machine } = run;
    return {
      onSpeechStart: () => {
        dbg('vad', 'start');
        if (machine.state === 'agent_speaking') this.metrics.bargeInStart();
        machine.vadSpeechStart();
      },
      onSpeechRealStart: () => (dbg('vad', 'real start'), machine.vadSpeechRealStart()),
      onMisfire: () => (dbg('vad', 'misfire'), machine.vadMisfire()),
      onSpeechEnd: (audio: Float32Array) => {
        const whisper = run.stt?.whisper ?? null;
        dbg('vad', 'end', `${(audio.length / 16000).toFixed(2)}s of audio`);
        if (!machine.vadSpeechEnd(audio, whisper !== null)) return;
        this.metrics.speechEnd();
        if (!whisper) return;
        whisper.transcribe(audio).then(
          (text) => {
            dbg('whisper', 'segment text', text);
            this.metrics.sttSegment();
            machine.segmentTranscribed(cleanTranscript(text));
          },
          (e: unknown) => {
            machine.segmentTranscribed('');
            this.emitNotice(run, makeNotice('warn', 'model-load', `Speech recognition hit an error (${toError(e).message}). Say it again, or type.`));
          },
        );
      },
    };
  }

  /** Whole-text reply: the "first token" is the moment it arrives. */
  private tapText(run: Run, text: string): string {
    this.metrics.firstToken();
    run.machine.setExpectation(looksLikeYesNoQuestion(text) ? 'yesno' : 'open');
    return text;
  }

  /** Pass LLM tokens through; note the first one for latency, and once the stream ends whether the agent asked a yes/no question. */
  private async *tapStream(run: Run, source: AsyncIterable<string>): AsyncGenerator<string> {
    let spoken = '';
    let first = true;
    for await (const chunk of source) {
      if (first && chunk) {
        first = false;
        this.metrics.firstToken();
      }
      spoken += chunk;
      yield chunk;
    }
    run.machine.setExpectation(looksLikeYesNoQuestion(spoken) ? 'yesno' : 'open');
  }

  private teardown(run: Run): void {
    run.dead = true;
    run.speaker?.cancel();
    run.speaker?.dispose();
    run.stt?.whisper?.dispose();
    run.stt?.browser?.stop();
    if (run.vad) void run.vad.destroy().catch(() => undefined);
    run.micMeter?.dispose();
    run.mic?.close();
    void run.context?.close().catch(() => undefined);
    run.mic = run.vad = run.stt = run.speaker = run.micMeter = run.context = null;
    run.machine.shutdown();
  }
}

/** Hardware + browser audio output delay, when the browser reports it. */
function outputLatencyMs(context: AudioContext): number | null {
  const out = (context as AudioContext & { outputLatency?: number }).outputLatency;
  const total = (context.baseLatency ?? 0) + (out ?? 0);
  return total > 0 ? Math.round(total * 1000) : null;
}
