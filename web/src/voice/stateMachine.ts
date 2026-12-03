/**
 * VoiceStateMachine: the pure orchestration core. It owns VoiceState transitions, turn accumulation,
 * barge-in confirmation and end-of-turn scheduling. No DOM, no audio: the engine feeds it VAD / STT /
 * TTS events and it calls back through MachineHooks. Uses setTimeout/Date.now so tests can use fake timers.
 *
 *   idle -> loading -> listening -> user_speaking -> (turn end) -> thinking -> agent_speaking -> listening
 */
import type { AnswerExpectation, VoiceState } from './types';
import { TurnDetector, type EndpointingPolicy, type TurnDecision } from './turnDetector';
import { dbg } from './logger';

export interface MachineHooks {
  onState(s: VoiceState): void;
  onInterim(text: string): void;
  onTranscript(text: string): void;
  /** Stop agent audio immediately (barge-in confirmed). */
  interruptAgent(): void;
  /** The turn was finalized or dropped; STT sources should forget accumulated text. */
  onTurnReset?(): void;
}

export interface MachineConfig {
  /** VAD redemption: its "speech end" event fires this long after real silence began. */
  redemptionMs: number;
  /** Speech must persist this long during agent audio before it counts as barge-in. */
  bargeInSustainMs: number;
  /** Ignore VAD for this long after agent audio starts (speaker bleed / AEC convergence). */
  echoGuardMs: number;
}

export const DEFAULT_MACHINE_CONFIG: Readonly<MachineConfig> = {
  redemptionMs: 320,
  bargeInSustainMs: 250,
  echoGuardMs: 150,
};

const MIN_TICK_MS = 20;
const isThenable = (v: TurnDecision | Promise<TurnDecision>): v is Promise<TurnDecision> =>
  typeof (v as Promise<TurnDecision>).then === 'function';

export class VoiceStateMachine {
  private current: VoiceState = 'idle';
  private cfg: MachineConfig;
  private readonly fallback = new TurnDetector();

  private vadActive = false;
  private segmentAccepted = false;
  private speechStartedAt = 0;
  private speechMs = 0;
  private lastSpeechEndAt: number | null = null;
  private pausesMs: number[] = [];
  private segments: string[] = [];
  private liveText = '';
  private lastInterim = '';
  private pending = 0;
  private tailAudio: Float32Array | undefined;
  private expectation: AnswerExpectation | undefined;
  private agentStartedAt = 0;
  private bargeTimer: ReturnType<typeof setTimeout> | null = null;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private evalToken = 0;

  constructor(
    private readonly hooks: MachineHooks,
    private readonly policy: EndpointingPolicy = new TurnDetector(),
    config: Partial<MachineConfig> = {},
  ) {
    this.cfg = { ...DEFAULT_MACHINE_CONFIG, ...config };
  }

  get state(): VoiceState {
    return this.current;
  }

  /** Adjust timings once the environment is known (e.g. whether echo cancellation is active). */
  setConfig(update: Partial<MachineConfig>): void {
    this.cfg = { ...this.cfg, ...update };
  }

  // ---- lifecycle -------------------------------------------------------------------------------
  begin(): void {
    if (this.current === 'idle') this.setState('loading');
  }

  ready(): void {
    if (this.current === 'loading') this.setState('listening');
  }

  shutdown(): void {
    this.clearTimers();
    this.resetTurn();
    this.vadActive = false;
    this.segmentAccepted = false;
    this.expectation = undefined;
    this.setState('idle');
  }

  // ---- VAD events ------------------------------------------------------------------------------
  vadSpeechStart(): void {
    if (this.current === 'idle' || this.current === 'loading') return;
    this.vadActive = true;
    this.speechStartedAt = Date.now();
    this.evalToken++;
    this.clearTimer('end');

    if (this.current === 'agent_speaking') {
      this.segmentAccepted = false;
      const guardLeft = Math.max(0, this.agentStartedAt + this.cfg.echoGuardMs - Date.now());
      this.clearTimer('barge');
      this.bargeTimer = setTimeout(() => this.confirmBargeIn(), guardLeft + this.cfg.bargeInSustainMs);
      return;
    }
    this.segmentAccepted = true;
  }

  vadSpeechRealStart(): void {
    if (!this.vadActive || !this.segmentAccepted) return;
    if (this.current === 'listening' || this.current === 'thinking') {
      this.beginUserTurn();
    } else if (this.current === 'user_speaking' && this.lastSpeechEndAt !== null) {
      this.pausesMs.push(Date.now() - (this.lastSpeechEndAt - this.cfg.redemptionMs));
    }
  }

  vadMisfire(): void {
    this.vadActive = false;
    this.segmentAccepted = false;
    this.clearTimer('barge');
    this.evaluate();
  }

  /**
   * @param transcribing true when the caller will deliver this segment's text via segmentTranscribed().
   * @returns whether the segment belongs to the user (false for agent echo / invalid states).
   */
  vadSpeechEnd(audio?: Float32Array, transcribing = false): boolean {
    const accepted = this.segmentAccepted && this.vadActive;
    this.vadActive = false;
    this.segmentAccepted = false;
    this.clearTimer('barge');
    if (!accepted || this.current === 'idle' || this.current === 'loading' || this.current === 'agent_speaking') {
      return false;
    }
    if (this.current !== 'user_speaking') this.beginUserTurn();

    const now = Date.now();
    this.speechMs += Math.max(0, now - this.speechStartedAt - this.cfg.redemptionMs);
    this.lastSpeechEndAt = now;
    this.tailAudio = audio;
    if (transcribing) this.pending++;
    this.evaluate();
    return true;
  }

  // ---- STT events ------------------------------------------------------------------------------
  /** Whisper path: text of one VAD segment (pass '' when nothing intelligible). */
  segmentTranscribed(text: string): void {
    if (this.pending > 0) this.pending--;
    if (this.current !== 'user_speaking') return;
    const t = text.trim();
    if (t) this.segments.push(t);
    this.emitInterim();
    this.evaluate();
  }

  /** Browser-STT path: the full text of the current turn as heard so far (interim included). */
  setLiveText(text: string): void {
    if (this.current !== 'listening' && this.current !== 'user_speaking') return;
    this.liveText = text.trim();
    this.emitInterim();
    this.evaluate();
  }

  // ---- agent side ------------------------------------------------------------------------------
  setExpectation(e: AnswerExpectation | undefined): void {
    this.expectation = e;
  }

  canAgentSpeak(): boolean {
    return this.current === 'listening' || this.current === 'thinking' || this.current === 'agent_speaking';
  }

  setThinking(on: boolean): void {
    if (on && this.current === 'listening') this.setState('thinking');
    else if (!on && this.current === 'thinking') this.setState('listening');
  }

  agentSpeechStart(): void {
    if (this.current !== 'listening' && this.current !== 'thinking') return;
    this.agentStartedAt = Date.now();
    this.hooks.onTurnReset?.();
    this.setState('agent_speaking');
  }

  agentSpeechEnd(): void {
    if (this.current !== 'agent_speaking') return;
    this.clearTimer('barge');
    this.setState('listening');
  }

  // ---- internals -------------------------------------------------------------------------------
  private setState(next: VoiceState): void {
    if (next === this.current) return;
    dbg('machine', this.current, '->', next);
    this.current = next;
    this.hooks.onState(next);
  }

  private confirmBargeIn(): void {
    this.bargeTimer = null;
    if (!this.vadActive || this.current !== 'agent_speaking') return;
    this.segmentAccepted = true;
    this.beginUserTurn(); // state first, so the interrupt's agentSpeechEnd() is a no-op
    this.hooks.interruptAgent();
  }

  private beginUserTurn(): void {
    this.segments = [];
    this.speechMs = 0;
    this.pausesMs = [];
    this.lastSpeechEndAt = null;
    this.lastInterim = '';
    this.pending = 0;
    this.setState('user_speaking');
  }

  private currentText(): string {
    return [...this.segments, this.liveText].filter(Boolean).join(' ').trim();
  }

  private emitInterim(): void {
    if (this.current !== 'user_speaking') return;
    const text = this.currentText();
    if (text && text !== this.lastInterim) {
      this.lastInterim = text;
      this.hooks.onInterim(text);
    }
  }

  private evaluate(): void {
    this.clearTimer('end');
    if (this.current !== 'user_speaking' || this.vadActive || this.pending > 0 || this.lastSpeechEndAt === null) return;
    const silenceMs = Date.now() - this.lastSpeechEndAt + this.cfg.redemptionMs;
    const input = {
      silenceMs,
      text: this.currentText(),
      speaking: false,
      speechMs: this.speechMs,
      midTurnPausesMs: this.pausesMs,
      expect: this.expectation,
      tailAudio: this.tailAudio,
    };
    const result = this.policy.update(input);
    if (!isThenable(result)) return this.apply(result, silenceMs);
    const token = ++this.evalToken;
    result.then(
      (d) => token === this.evalToken && this.current === 'user_speaking' && !this.vadActive && this.apply(d, silenceMs),
      () => token === this.evalToken && this.apply(this.fallback.update(input), silenceMs),
    );
  }

  private apply(d: TurnDecision, silenceMs: number): void {
    dbg('turn', d.reason, `wait=${d.waitMs} silence=${Math.round(silenceMs)} conf=${d.confidence.toFixed(2)}`);
    if (d.endOfTurn) return this.finalize();
    this.endTimer = setTimeout(() => {
      this.endTimer = null;
      this.evaluate();
    }, Math.max(MIN_TICK_MS, d.waitMs - silenceMs));
  }

  private finalize(): void {
    const text = this.currentText();
    this.clearTimers();
    this.resetTurn();
    this.expectation = undefined;
    this.hooks.onTurnReset?.();
    if (!text) return this.setState('listening');
    this.setState('thinking');
    this.hooks.onTranscript(text);
  }

  private resetTurn(): void {
    this.segments = [];
    this.liveText = '';
    this.lastInterim = '';
    this.speechMs = 0;
    this.pausesMs = [];
    this.lastSpeechEndAt = null;
    this.pending = 0;
    this.tailAudio = undefined;
    this.evalToken++;
  }

  private clearTimer(which: 'end' | 'barge'): void {
    const key = which === 'end' ? 'endTimer' : 'bargeTimer';
    const t = this[key];
    if (t !== null) clearTimeout(t);
    this[key] = null;
  }

  private clearTimers(): void {
    this.clearTimer('end');
    this.clearTimer('barge');
  }
}
