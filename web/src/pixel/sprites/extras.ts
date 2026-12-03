import { autoOutline } from '../grid';

// Small floating decorations drawn on top of a character.

/** Thought bubble 17x14 including two trailing circles at the bottom-left. */
export const BUBBLE: readonly string[] = [
  '..kkkkkkkkkkkkk..',
  '.kwwwwwwwwwwwwwk.',
  'kwwwwwwwwwwwwwwwk',
  'kwwwwwwwwwwwwwwwk',
  'kwwwwwwwwwwwwwwwk',
  'kwwwwwwwwwwwwwwwk',
  '.kwwwwwwwwwwwwwk.',
  '..kkkkkkkkkkkkk..',
  '.................',
  '..k..............',
  '.kwk.............',
  '..k..............',
  '.kk..............',
  '.kk..............',
];

/** Ellipsis dots inside the bubble: x offsets of 2x2 dots. */
export const BUBBLE_DOT_X = [4, 8, 12] as const;
export const BUBBLE_DOT_Y = 3;
export const DOT = ['kk', 'kk'];

const arc = (rows: string[]) => autoOutline(rows, 'k');
/** Soundwave arcs, small to large, opening toward the character. */
export const WAVES: readonly (readonly string[])[] = [
  arc(['.h', 'h.', 'h.', 'h.', '.h']),
  arc(['..h', '.h.', 'h..', 'h..', 'h..', '.h.', '..h']),
  arc(['...h', '..h.', '.h..', 'h...', 'h...', 'h...', '.h..', '..h.', '...h']),
];

export const SPARKLE_S: readonly string[] = ['.y.', 'yhy', '.y.'];
export const SPARKLE_L: readonly string[] = ['..y..', '..y..', 'yyhyy', '..y..', '..y..'];

/** Sleepy z glyphs, small to large, pre-outlined so they read on any background. */
export const ZEE: readonly (readonly string[])[] = [
  autoOutline(['hhh', '.h.', 'hhh']),
  autoOutline(['hhhh', '..h.', '.h..', 'hhhh']),
  autoOutline(['hhhhh', '...h.', '..h..', '.h...', 'hhhhh']),
];
