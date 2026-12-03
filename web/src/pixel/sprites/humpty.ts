import type { CharacterDef } from './types';
import { mirrorRows } from '../grid';

// Humpty: round cream egg, hairline cracks held with plasters and stitches. 25x32 logical px.
export const HUMPTY_BODY: readonly string[] = [
  '.........................',
  '..........kkkkk..........',
  '........kkcccccku........',
  '.......kcccccccuck.......',
  '......kcccccccccuck......',
  '.....kcccccccccuuuuuu....',
  '....kcccccccccupppppou...',
  '...kccwwwcccccupoooopu...',
  '...kcwwwwwcccccuuuuuuk...',
  '..kcccwwwwccccccccuccck..',
  '..kccccwwccccccccucccCk..',
  '..kcccccccccccccccccCck..',
  '.kcccccccccccccccccCcCCk.',
  '.kccccccccccccccccCcCCCk.',
  '.kcccccccccccccccCcCCCCk.',
  '.kccccccccccccccCcCCCCCk.',
  '.kcccccccccccccCcCCCCCCk.',
  '.kcccuccccccccCcCCCCCCbk.',
  '.kccckukcccccCcCCCCCCbCk.',
  '.kccccucccccCcCCCCCCuCbk.',
  '.kcccckukccCcCCCCCCuCbbk.',
  '..kccccuccCcCCCCCCbCubk..',
  '..kcccckukcCCCCCCbCubbk..',
  '...kccccucCCCCCCbCbbbk...',
  '...kcccCcuCCCCCbCbbbbk...',
  '....kcCcCCCCCCbCbbbbk....',
  '.....kkCCCCCCbCbbbkk.....',
  '.......kkCCCbCbbkk.......',
  '.....kkkkkkkkkkkkkkk.....',
  '....krrrrrk...krrrrrk....',
  '....kRRRRRk...kRRRRRk....',
  '.....kkkkk.....kkkkk.....',
];

const ARM_DOWN = [".kkk","kcck","kcCk","kcCk","kCCk","kCCk",".kkk"];
const ARM_UP = ["kk...","kck..","kcck.",".kck.",".kcck","..kCk","..kCk","...kk"];
const ARM_CUP = [".kk..","kcck.","kcck.",".kck.",".kcck","..kCk","...kk"];

export const HUMPTY: CharacterDef = {
  id: 'humpty',
  w: 25,
  h: 32,
  body: HUMPTY_BODY,
  splitY: 25,
  defaultBrows: 'none',
  arms: {
    down: [
      { x: 0, y: 15, rows: ARM_DOWN },
      { x: 21, y: 15, rows: mirrorRows(ARM_DOWN) },
    ],
    up: [
      { x: 0, y: 7, rows: ARM_UP },
      { x: 20, y: 7, rows: mirrorRows(ARM_UP) },
    ],
    cup: [
      { x: 0, y: 15, rows: ARM_DOWN },
      { x: 20, y: 8, rows: mirrorRows(ARM_CUP) },
    ],
  },
  eyeL: { x: 8, y: 12 },
  eyeR: { x: 14, y: 12 },
  mouth: { x: 10, y: 19 },
  cheeks: [{ x: 5, y: 17 }, { x: 18, y: 17 }],
  statics: [],
  bubble: { x: 15, y: -12 },
  waves: { x: 26, y: 12 },
};
