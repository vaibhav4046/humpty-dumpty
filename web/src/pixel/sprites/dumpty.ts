import type { CharacterDef } from './types';
import { mirrorRows } from '../grid';

// Dumpty: taller, slimmer ivory egg with top hat, monocle, bow tie and a clipboard. 25x40 logical px.
export const DUMPTY_BODY: readonly string[] = [
  '.........................',
  '........kkkkkkkkk........',
  '........kNaNNNNNk........',
  '........kNaNNNNNk........',
  '........kNaNNNNNk........',
  '........krrrrrrrk........',
  '........kRRRRRRRk........',
  '...kkkkkkkkkkkkkkkkkkk...',
  '..kNNaaaaaNNNNNNNNNNNNk..',
  '..kNNNNNNNNNNNNNNNNNNNk..',
  '...kkkkkkkkkkkkkkkkkkk...',
  '.......kwwwwwwwwwk.......',
  '......kwwwwwwwwwwwk......',
  '......kwwwwwwwwwwwk......',
  '.....kwhhhwwwwwwwwwk.....',
  '.....kwhhhwwwwwwwwwk.....',
  '....kwwhhhwwwwwwwwwwk....',
  '....kwwhhhwwwwwwwwwwk....',
  '....kwwwwwwwwwwwwwwek....',
  '...kwwwwwwwwwwwwwwewek...',
  '...kwwwwwwwwwwwwweweek...',
  '...kwwwwwwwwwwwweweeek...',
  '...kwwwwwwwwwwweweeeek...',
  '...kwwwwwwwwwweweeeeek...',
  '...kwwwwwwwwwwweeeeeek...',
  '...kwwwwwwwwwweeeeeeEk...',
  '...kwwwwwwwwweeeeeeEek...',
  '...kwwwwwwwweeeeeeEeEk...',
  '...kwwwwrRweeeeRrEeEEk...',
  '....kwwwrrrkkkrrreEEk....',
  '....kwwwrrrkkkrrrEEEk....',
  '.....kwwrReeeeeRreEk.....',
  '.....kweweeeeeeEeEEk.....',
  '......kweeeeeeEeEEk......',
  '.......keeeeeEeEEk.......',
  '........kkeeEeEkk........',
  '.....kkkkkkkkkkkkkkk.....',
  '....kKKKKKk...kKKKKKk....',
  '....kKmKKKk...kKmKKKk....',
  '.....kkkkk.....kkkkk.....',
];

const ARM_DOWN = [".kkk","kwwk","kwek","kwek","keek","keek",".kkk"];
const ARM_CUP = [".kk..","kwwk.","kwwk.",".kwk.",".kwwk","..kek","...kk"];
const CLIPBOARD = ["..kkkk..",".kEEEEk.","kBBBBBBk","kBhhhhBk","kBhmmhBk","kBhhhhBk","kBhmmmBk","kBhhhhBk","kBhmmhBk","kBhhhhBk","kBBBBBBk",".kkkkkk."];
const HAND = ["kwwk","kwwk",".kk."];

const MONOCLE = ['.yyy.', 'y...y', 'y...y', 'y...y', 'y...y', '.yyy.'];

export const DUMPTY: CharacterDef = {
  id: 'dumpty',
  w: 25,
  h: 40,
  body: DUMPTY_BODY,
  splitY: 33,
  defaultBrows: 'think',
  arms: {
    down: [
      { x: 1, y: 21, rows: ARM_DOWN },
      { x: 16, y: 21, rows: CLIPBOARD },
      { x: 14, y: 26, rows: HAND },
    ],
    up: [
      { x: 0, y: 9, rows: ['kk...', 'kwk..', 'kwwk.', '.kwk.', '.kwwk', '..kek', '..kek', '...kk'] },
      { x: 17, y: 12, rows: CLIPBOARD },
    ],
    cup: [
      { x: 1, y: 21, rows: ARM_DOWN },
      { x: 16, y: 21, rows: CLIPBOARD },
      { x: 14, y: 26, rows: HAND },
      { x: 20, y: 12, rows: mirrorRows(ARM_CUP) },
    ],
  },
  eyeL: { x: 8, y: 17 },
  eyeR: { x: 14, y: 17 },
  mouth: { x: 10, y: 24 },
  cheeks: [],
  statics: [
    { x: 13, y: 16, rows: MONOCLE },
    { x: 18, y: 22, rows: ['Y', '.', 'Y'] },
    { x: 19, y: 25, rows: ['Y', '.', 'Y'] },
  ],
  bubble: { x: 15, y: -12 },
  waves: { x: 26, y: 17 },
};
