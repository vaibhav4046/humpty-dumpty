import type { Rows } from '../grid';

export type Who = 'humpty' | 'dumpty';
export type SpriteState = 'idle' | 'listening' | 'thinking' | 'talking' | 'happy' | 'sleepy';
export type ArmPose = 'down' | 'up' | 'cup';

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A grid placed at a logical offset inside a character's canvas. */
export interface Layer extends Point {
  readonly rows: Rows;
}

export interface CharacterDef {
  readonly id: Who;
  readonly w: number;
  readonly h: number;
  readonly body: Rows;
  /** Row where the body is split for the breathing stretch (below the face, above the shoes). */
  readonly splitY: number;
  readonly arms: Readonly<Record<ArmPose, readonly Layer[]>>;
  readonly eyeL: Point;
  readonly eyeR: Point;
  readonly mouth: Point;
  readonly cheeks: readonly Point[];
  readonly statics: readonly Layer[];
  /** Top-left of the thought bubble. */
  readonly bubble: Point;
  /** Where the soundwave arcs start. */
  readonly waves: Point;
  /** Eyebrows shown when nothing else is going on. */
  readonly defaultBrows: BrowKey;
}

export type BrowKey = 'none' | 'raised' | 'think';
export type EyeKey = 'open' | 'squint' | 'closed' | 'happy' | 'up' | 'sleepy';
export type MouthKey = 'smile' | 'flat' | 'small' | 'mid' | 'wide' | 'grin' | 'o';
