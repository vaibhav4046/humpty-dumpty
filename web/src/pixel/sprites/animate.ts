import { mouthForOpening } from './faces';
import type { ArmPose, BrowKey, EyeKey, MouthKey, SpriteState } from './types';

/** Sprite animation runs at this many frames per second. */
export const SPRITE_FPS = 12;
export const FRAME_MS = 1000 / SPRITE_FPS;

export type Extra =
  | { readonly kind: 'bubble'; readonly dots: number }
  | { readonly kind: 'waves'; readonly count: number }
  | { readonly kind: 'sparkle'; readonly phase: number }
  | { readonly kind: 'zzz'; readonly count: number };

export interface FrameSpec {
  readonly dx: number;
  readonly dy: number;
  /** 1 = inhale: the upper body rises one pixel and the egg stretches. */
  readonly stretch: 0 | 1;
  readonly arms: ArmPose;
  readonly eyes: EyeKey;
  readonly mouth: MouthKey;
  readonly brows: BrowKey;
  readonly bigCheeks: boolean;
  readonly extras: readonly Extra[];
}

export interface FrameInput {
  readonly state: SpriteState;
  /** Milliseconds since the animation started. */
  readonly t: number;
  /** 0..1 mouth opening; only used while talking. Undefined = synthesise a talking rhythm. */
  readonly mouth?: number;
  readonly defaultBrows: BrowKey;
  /** Shift the blink so two characters on screen do not blink in lockstep. */
  readonly blinkOffset?: number;
  /** Freeze on a representative still (prefers-reduced-motion). */
  readonly still?: boolean;
}

const JUMP = [0, -2, -4, -5, -5, -4, -2, 0] as const;
const BLINK_PERIOD = 3400;
const BLINK_LEN = 170;

function blinking(t: number, offset: number): boolean {
  return (t + offset) % BLINK_PERIOD < BLINK_LEN;
}

/** Deterministic stand-in for speech energy when no `mouth` value is supplied. */
export function syntheticMouth(t: number): number {
  const a = Math.sin(t / 95) * 0.5 + 0.5;
  const b = Math.sin(t / 233 + 1.3) * 0.5 + 0.5;
  return Math.min(1, a * b * 1.6);
}

export function computeFrame(input: FrameInput): FrameSpec {
  const { state, defaultBrows, still = false } = input;
  const t = still ? 0 : Math.max(0, input.t); // negative time would index arrays out of range
  const tick = Math.floor(t / FRAME_MS);
  const blink = !still && blinking(t, input.blinkOffset ?? 0);
  const breathe = (period: number): 0 | 1 => (still ? 0 : (Math.floor(t / period) % 2) as 0 | 1);
  const base: FrameSpec = {
    dx: 0,
    dy: 0,
    stretch: 0,
    arms: 'down',
    eyes: blink ? 'closed' : 'open',
    mouth: 'smile',
    brows: defaultBrows,
    bigCheeks: false,
    extras: [],
  };

  switch (state) {
    case 'idle':
      return { ...base, stretch: breathe(700) };
    case 'listening':
      return {
        ...base,
        dx: 1,
        stretch: breathe(900),
        arms: 'cup',
        eyes: blink ? 'closed' : 'squint',
        mouth: 'flat',
        brows: 'raised',
        extras: [{ kind: 'waves', count: still ? 3 : Math.floor(t / 260) % 4 }],
      };
    case 'thinking':
      return {
        ...base,
        stretch: breathe(900),
        eyes: 'up',
        mouth: 'flat',
        brows: 'think',
        extras: [{ kind: 'bubble', dots: still ? 3 : 1 + (Math.floor(t / 380) % 3) }],
      };
    case 'talking': {
      const m = still ? (input.mouth ?? 0.5) : (input.mouth ?? syntheticMouth(t));
      return { ...base, mouth: mouthForOpening(m) };
    }
    case 'happy':
      return {
        ...base,
        dy: still ? 0 : JUMP[tick % JUMP.length],
        arms: 'up',
        eyes: 'happy',
        mouth: 'grin',
        bigCheeks: true,
        extras: [{ kind: 'sparkle', phase: still ? 0 : Math.floor(tick / 3) % 4 }],
      };
    case 'sleepy':
      return {
        ...base,
        stretch: breathe(1600),
        eyes: 'sleepy',
        mouth: 'o',
        brows: 'none',
        extras: [{ kind: 'zzz', count: still ? 3 : Math.floor(t / 500) % 4 }],
      };
  }
}

/** Stable string for change detection: redraw only when this changes. */
export function frameKey(spec: FrameSpec): string {
  return JSON.stringify(spec);
}
