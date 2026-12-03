/**
 * VoiceEngine: private, in-browser, real-time voice loop.
 *   mic -> Silero VAD -> (Whisper | Web Speech) -> TurnDetector/state machine -> onTranscript
 *   speak() -> sentence pipeline -> (Kokoro | speechSynthesis), with barge-in.
 * The decision logic lives in VoiceStateMachine; this class only wires browser resources to it.
 */
import { cleanTranscript, looksLikeYesNoQuestion } from './linguistics';
import { LevelMeter, openMic, type MicSession } from './mic';
import { dbg } from './logger';
import { VoiceStateMachine } from './stateMachine';
import { TurnDetector, type EndpointingPolicy } from './turnDetector';
import { createVad, VAD_TUNING, type VadHandle } from './vad';
import { loadStt, loadTts, type Speaker, type SttSetup } from './engineLoaders';
import type { VoiceEvents, VoiceOptions, VoiceState } from './types';

const DEFAULT_LANG = 'en-US';
// Without confirmed echo cancellation, be slower to believe "the user is talking over the agent".
const BARGE_IN_AEC = { echoGuardMs: 60, bargeInSustainMs: 250 };
const BARGE_IN_NO_AEC = { echoGuardMs: 150, bargeInSustainMs: 400 };

class StartAborted extends Error {}

interface Run {
  dead: boolean;
  machine: VoiceStateMachine;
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

  constructor(
    private readonly opts: VoiceOptions,
    private readonly events: VoiceEvents,
    private readonly policy: EndpointingPolicy = new TurnDetector(),
  ) {}

  get state(): VoiceState {
    return this.run?.machine.state ?? 'idle';
  }

  /** Mic + VAD + model loading. Idempotent. Fatal failures call onError and reject. */
  start(): Promise<void> {
    if (this.run) return this.starting ?? Promise.resolve();
    const run: Run = {
      dead: false,
      machine: this.createMachine(),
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

  async speak(text: string | AsyncIterable<string>): Promise<void> {
    if (this.starting) await this.starting;
    const run = this.run;
    if (!run?.speaker) throw new Error('VoiceEngine is not started');
    const input = typeof text === 'string' ? text : this.tapStream(run, text);
    if (typeof text === 'string') run.machine.setExpectation(looksLikeYesNoQuestion(text) ? 'yesno' : 'open');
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

  // ---- internals -------------------------------------------------------------------------------
  private get lang(): string {
    return this.opts.lang ?? DEFAULT_LANG;
  }

  private createMachine(): VoiceStateMachine {
    return new VoiceStateMachine(
      {
        onState: (s) => this.events.onState(s),
        onInterim: (t) => this.events.onInterim?.(t),
        onTranscript: (t) => this.events.onTranscript(t),
        interruptAgent: () => this.interrupt(),
        onTurnReset: () => this.run?.stt?.browser?.resetTurn(),
      },
      this.policy,
      { redemptionMs: VAD_TUNING.redemptionMs },
    );
  }

  private alive(run: Run): void {
    if (run.dead) throw new StartAborted();
  }

  private async boot(run: Run): Promise<void> {
    const { machine } = run;
    const progress = (label: string, pct: number) => !run.dead && this.events.onProgress?.(label, pct);
    const warn = (e: Error) => !run.dead && this.events.onError(e);
    machine.begin();

    progress('Microphone', 0);
    const mic = await openMic();
    run.mic = mic;
    this.alive(run);
    machine.setConfig(mic.aec ? BARGE_IN_AEC : BARGE_IN_NO_AEC);
    dbg('engine', 'mic ready, aec =', mic.aec);

    const meter = new LevelMeter(mic.context, (v) => this.events.onMicLevel?.(v));
    mic.context.createMediaStreamSource(mic.stream).connect(meter.input);
    meter.start();
    run.micMeter = meter;
    progress('Microphone', 100);

    const io = { progress, warn };
    const speakLevel = (v: number) => !run.dead && this.events.onSpeakLevel?.(v);
    const hooks = {
      onStart: () => {
        if (!machine.canAgentSpeak()) return false;
        machine.agentSpeechStart();
        return true;
      },
      onIdle: () => machine.agentSpeechEnd(),
    };
    // allSettled: a failure must not leave sibling loads running into a torn-down run.
    const settled = await Promise.allSettled([
      createVad(mic, this.vadHandlers(run)).then((v) => (run.vad = v)),
      loadStt(
        this.opts.stt,
        this.lang,
        io,
        (t) => machine.setLiveText(t),
        (e) => this.events.onError(e),
      ).then((s) => (run.stt = s)),
      loadTts(this.opts.tts, mic.context, this.lang, hooks, speakLevel, io).then((s) => (run.speaker = s)),
    ]);
    for (const r of settled) if (r.status === 'rejected') throw r.reason;
    this.alive(run);
    const { vad, stt } = run;
    if (!vad || !stt) throw new Error('Voice stack failed to initialise');
    progress('Voice activity model', 100);
    await vad.start();
    this.alive(run);
    stt.browser?.start();
    machine.ready();
  }

  private vadHandlers(run: Run) {
    const { machine } = run;
    return {
      onSpeechStart: () => (dbg('vad', 'start'), machine.vadSpeechStart()),
      onSpeechRealStart: () => (dbg('vad', 'real start'), machine.vadSpeechRealStart()),
      onMisfire: () => (dbg('vad', 'misfire'), machine.vadMisfire()),
      onSpeechEnd: (audio: Float32Array) => {
        const whisper = run.stt?.whisper ?? null;
        dbg('vad', 'end', `${(audio.length / 16000).toFixed(2)}s of audio`);
        if (!machine.vadSpeechEnd(audio, whisper !== null) || !whisper) return;
        whisper.transcribe(audio).then(
          (text) => (dbg('whisper', 'segment text', text), machine.segmentTranscribed(cleanTranscript(text))),
          (e: unknown) => {
            machine.segmentTranscribed('');
            if (!run.dead) this.events.onError(toError(e));
          },
        );
      },
    };
  }

  /** Pass LLM tokens through; once the stream ends, remember whether the agent asked a yes/no question. */
  private async *tapStream(run: Run, source: AsyncIterable<string>): AsyncGenerator<string> {
    let spoken = '';
    for await (const chunk of source) {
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
    run.mic = run.vad = run.stt = run.speaker = run.micMeter = null;
    run.machine.shutdown();
  }
}
