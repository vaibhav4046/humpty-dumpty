import { autoOutline, mirrorRows } from '../grid';

// Small props. Everything here is outlined automatically so it reads on any scene.

export const CROWN: readonly string[] = autoOutline([
  'y...y...y',
  'yy.yyy.yy',
  'ywyyyyyyy',
  'yyyyryyyy',
  'YYYYYYYYY',
]);

export const ENVELOPE: readonly string[] = autoOutline([
  'hhhhhhhhhhhh',
  'hEhhhhhhhhEh',
  'hhEhhhhhhEhh',
  'hhhEhhhhEhhh',
  'hhhhEErEhhhh',
  'hhhhhrRhhhhh',
  'hhhhhhhhhhhh',
  'eeeeeeeeeeee',
]);

export const BRIEFCASE: readonly string[] = autoOutline([
  '...uuuu...',
  '...u..u...',
  'bbbbbbbbbb',
  'bBBBBBBBBb',
  'bBBBBBBBBb',
  'bBBByyBBBb',
  'bBBBBBBBBb',
  'uuuuuuuuuu',
]);

const COIN_FACE = ['..yyyy..', '.ywyyyy.', 'ywyyYyyY', 'yyyyYyyY', 'yyyyYyyY', 'yyyyYyyY', '.yyyYyY.', '..YYYY..'];
const COIN_TURN = ['...yyy..', '..ywyY..', '..yyyY..', '..yyyY..', '..yyyY..', '..yyyY..', '..yyyY..', '...YYY..'];
const COIN_EDGE = ['...yY...', '...yY...', '...yY...', '...yY...', '...yY...', '...yY...', '...yY...', '...YY...'];

/** Spinning coin: four frames, each 10x10 once outlined. */
export const COIN_FRAMES: readonly (readonly string[])[] = [COIN_FACE, COIN_TURN, COIN_EDGE, mirrorRows(COIN_TURN)].map((f) => autoOutline(f));

/** Firefly glow: dim, halo, bright. All 5x5 so they can swap in place. */
export const FIREFLY_FRAMES: readonly (readonly string[])[] = [
  ['.....', '.....', '..Y..', '.....', '.....'],
  ['.....', '..y..', '.yhy.', '..y..', '.....'],
  ['..y..', '.yhy.', 'yhhhy', '.yhy.', '..y..'],
];
