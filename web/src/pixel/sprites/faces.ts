import type { BrowKey, EyeKey, MouthKey } from './types';
import type { Rows } from '../grid';

export interface Bitmap {
  readonly dx: number;
  readonly dy: number;
  readonly rows: Rows;
}

const OPEN = ['.k.', 'kwk', 'kkk', '.k.'];

/** One eye, anchored top-left at the character's eye position. */
export const EYES: Readonly<Record<EyeKey, Bitmap>> = {
  open: { dx: 0, dy: 0, rows: OPEN },
  up: { dx: 1, dy: -1, rows: OPEN },
  squint: { dx: 0, dy: 1, rows: ['kkk', 'kkk'] },
  closed: { dx: 0, dy: 2, rows: ['kkk'] },
  happy: { dx: 0, dy: 1, rows: ['.k.', 'k.k'] },
  sleepy: { dx: 0, dy: 2, rows: ['kkk', '.k.'] },
};

/** Mouth, anchored top-left; all are 5 wide so they centre on the egg. */
export const MOUTHS: Readonly<Record<MouthKey, Bitmap>> = {
  smile: { dx: 0, dy: 0, rows: ['k...k', '.kkk.'] },
  flat: { dx: 0, dy: 1, rows: ['.kkk.'] },
  small: { dx: 0, dy: 0, rows: ['.kkk.', '.kRk.', '.kkk.'] },
  mid: { dx: 0, dy: 0, rows: ['.kkk.', 'kRRRk', '.kkk.'] },
  wide: { dx: 0, dy: 0, rows: ['kkkkk', 'kRRRk', 'kRrRk', '.kkk.'] },
  grin: { dx: 0, dy: 0, rows: ['kkkkk', 'kwwwk', '.kkk.'] },
  o: { dx: 1, dy: 0, rows: ['kkk', 'kRk', 'kkk'] },
};

export const CHEEK = ['pp'];
export const CHEEK_BIG = ['pp', 'pp'];

/** Brow offsets relative to the eye anchor: [left dy, right dy]; null = none. */
export const BROWS: Readonly<Record<BrowKey, readonly [number, number] | null>> = {
  none: null,
  raised: [-2, -2],
  think: [-2, -3],
};

/** Map a continuous 0..1 mouth opening onto one of four talking shapes. */
export function mouthForOpening(v: number): MouthKey {
  const m = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  if (m < 0.08) return 'smile';
  if (m < 0.3) return 'small';
  if (m < 0.6) return 'mid';
  return 'wide';
}
