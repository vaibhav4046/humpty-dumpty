/**
 * TurnDetector: decides when the user's turn is really over. Pure TypeScript, no DOM.
 *
 * HONEST NOTE: this built-in detector is a HEURISTIC. It combines silence length with
 * rule-of-thumb text analysis (terminal punctuation, trailing conjunctions/fillers, unfinished
 * phrases, number dictation, yes/no cues, speech rate). It is not a trained model and will be wrong
 * on some turns, in both directions.
 *
 * PLUGGING IN A MODEL (the "README"):
 * Implement `EndpointingPolicy` and pass it to `VoiceEngine` / the state machine instead of
 * `new TurnDetector()`. Good candidates:
 *  - a text model (e.g. LiveKit's open-weights turn-detector ONNX model run with onnxruntime-web):
 *    feed `input.text`, return `endOfTurn` when P(end-of-turn) is high, map its probability to `confidence`;
 *  - an audio model (e.g. Pipecat "Smart Turn"): feed `input.tailAudio` (16 kHz mono Float32 of the
 *    last speech segment), same mapping.
 * `update` may be async; the state machine re-evaluates when it resolves and ignores stale answers.
 * Keep returning a `waitMs` hint so the machine can schedule the next check without polling.
 */
import type { AnswerExpectation } from './types';
import { analyzeText } from './linguistics';

export interface TurnInput {
  /** Silence since the user last spoke, in ms. */
  silenceMs: number;
  /** Transcript of the turn so far (may be empty). */
  text: string;
  /** True while the user is audibly speaking right now. */
  speaking: boolean;
  /** Total time the user has spoken this turn (for speech-rate adjustment). */
  speechMs?: number;
  /** Silence gaps already tolerated inside this turn (hesitation signal). */
  midTurnPausesMs?: readonly number[];
  /** What the agent just asked, if known. */
  expect?: AnswerExpectation;
  /** Last speech segment, 16 kHz mono; only used by audio-based policies. */
  tailAudio?: Float32Array;
}

export interface TurnDecision {
  endOfTurn: boolean;
  /** Total silence required before the turn is considered over, given the current evidence. */
  waitMs: number;
  /** 0..1 belief that the user has finished what they wanted to say. */
  confidence: number;
  reason: string;
}

export interface EndpointingPolicy {
  update(input: TurnInput): TurnDecision | Promise<TurnDecision>;
}

export interface TurnDetectorConfig {
  /** Wait when the text looks complete. */
  baseMs: number;
  /** Wait approached when the text looks clearly unfinished. */
  extendedMs: number;
  /** Absolute ceiling on silence before ending the turn. */
  hardMaxMs: number;
  /** Wait for a short answer to a yes/no question. */
  yesNoMs: number;
  /** Floor for any wait. */
  minWaitMs: number;
  /** Silence after which an empty-transcript turn is given up on. */
  noTextGiveUpMs: number;
}

export const DEFAULT_TURN_CONFIG: Readonly<TurnDetectorConfig> = {
  baseMs: 600,
  extendedMs: 2200,
  hardMaxMs: 4000,
  yesNoMs: 300,
  minWaitMs: 200,
  noTextGiveUpMs: 1500,
};

const SLOW_WPS = 1.8;
const FAST_WPS = 3.4;
const LONG_PAUSE_MS = 800;
const MIN_FACTOR = 0.85;
const MAX_FACTOR = 1.6;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export class TurnDetector implements EndpointingPolicy {
  readonly config: Readonly<TurnDetectorConfig>;

  constructor(config: Partial<TurnDetectorConfig> = {}) {
    const c = { ...DEFAULT_TURN_CONFIG, ...config };
    if (c.minWaitMs <= 0 || c.baseMs < c.minWaitMs || c.extendedMs < c.baseMs || c.hardMaxMs < c.extendedMs) {
      throw new RangeError('TurnDetector config must satisfy 0 < minWaitMs <= baseMs <= extendedMs <= hardMaxMs');
    }
    if (c.yesNoMs < 0 || c.noTextGiveUpMs <= 0) throw new RangeError('TurnDetector yesNoMs/noTextGiveUpMs invalid');
    this.config = c;
  }

  update(input: TurnInput): TurnDecision {
    const c = this.config;
    const silence = Math.max(0, input.silenceMs);
    const a = analyzeText(input.text);

    if (a.kind === 'empty') {
      const waitMs = c.noTextGiveUpMs;
      return {
        endOfTurn: !input.speaking && silence >= waitMs,
        waitMs,
        confidence: 0,
        reason: input.speaking ? 'speaking' : silence >= waitMs ? 'no-text-give-up' : 'no-text',
      };
    }

    let waitMs: number;
    let reason: string = a.reason;
    let adjustable = true;
    if (input.expect === 'yesno' && a.yesNo) {
      waitMs = c.yesNoMs;
      reason = 'yes-no-answer';
      adjustable = false;
    } else if (a.kind === 'incomplete') {
      waitMs = c.baseMs + (c.extendedMs - c.baseMs) * a.unfinished;
    } else if (a.kind === 'complete' && a.yesNo) {
      waitMs = c.baseMs * 0.75;
      reason = 'bare-yes-no';
    } else if (a.kind === 'question') {
      waitMs = c.baseMs * 0.85;
    } else if (a.kind === 'neutral') {
      waitMs = c.baseMs * 1.4;
    } else {
      waitMs = c.baseMs;
    }

    if (adjustable) {
      const f = this.paceFactor(a.words, a.fillers, input);
      if (f !== 1) reason += f > 1 ? ' (slow/hesitant speaker)' : ' (fast speaker)';
      waitMs *= f;
    }
    waitMs = Math.round(clamp(waitMs, c.minWaitMs, c.hardMaxMs));

    if (input.speaking) return { endOfTurn: false, waitMs, confidence: a.completeness, reason: 'speaking' };
    const endOfTurn = silence >= waitMs;
    const capped = endOfTurn && a.kind === 'incomplete' && waitMs >= c.hardMaxMs;
    return { endOfTurn, waitMs, confidence: a.completeness, reason: capped ? 'hard-max' : reason };
  }

  /** Multiplier from speech rate and hesitations; 1 when there is not enough evidence. */
  private paceFactor(words: number, fillers: number, input: TurnInput): number {
    let delta = 0;
    const speechMs = input.speechMs ?? 0;
    if (speechMs >= 1200 && words >= 4) {
      const wps = words / (speechMs / 1000);
      if (wps < SLOW_WPS) delta += ((SLOW_WPS - wps) / SLOW_WPS) * 0.35;
      else if (wps > FAST_WPS) delta -= 0.1;
    }
    const longPauses = (input.midTurnPausesMs ?? []).filter((p) => p >= LONG_PAUSE_MS).length;
    delta += Math.min(0.3, (fillers + longPauses) * 0.08);
    return clamp(1 + delta, MIN_FACTOR, MAX_FACTOR);
  }
}
