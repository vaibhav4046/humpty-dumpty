// World props: oak tree, bush, clouds, brick wall tile, grass tufts. Generated once, kept as the source of truth.

/** Oak tree 30x40 with apples */
export const TREE: readonly string[] = [
  '..............................',
  '............DDDDDD............',
  '..........DDggggggDD..........',
  '........DDlggGggggggDD........',
  '.......DglgggggggGggggD.......',
  '.......DGggggGggggggggD.......',
  '......DggggllgggglglGglD......',
  '......DgglllggggglggggGD......',
  '.....DgglllllglgggggggggD.....',
  '.....DgglllllggggggGggggD.....',
  '...DDggglllllggrrggggggggDD...',
  '..DgggggGlllgggRRgggllggDgGD..',
  '.DggggggglglgggggggGggGGgGGGD.',
  '.DgGggggglgggggggggGggGGGGGGD.',
  'DgGglggggrrggggggggGgDGGrrGGGD',
  'DgglgggglRRgggggggGlDGGGRRDGDD',
  'DgggggglgggggggggGgGGGGGGGDDGD',
  'DgggggGlggglggggGgGDGGDGGGDGDD',
  'DgggglgggggggggGgGGGDGGGGDGDDD',
  'DgglgggglgggggGgGDGGGGGGDGDDDD',
  '.DgglgrrgggggGgDDGGGGGGDGDDDD.',
  '.DggggRRgglgDgGGGDGGrrDGDDDDD.',
  '..DgggglgggGgDGGGGDDRRGDDDDD..',
  '...DDgggggGgGGGGGGDGDGDDDDD...',
  '.....DDDgGgGDDDGGDGDGDDDD.....',
  '........DGGGGGGGDGDDDD........',
  '.........DDGDGGDGDGDD.........',
  '..........DDGDDGDGDD..........',
  '............DDDDDDk...........',
  '............kbBBBuk...........',
  '............kbBBBuk...........',
  '............kbBBBuk...........',
  '............kbBBBuk...........',
  '............kbBBBuk...........',
  '............kbBBBuk...........',
  '............kbBBBuk...........',
  '............kbBBBuk...........',
  '..........BBkbBBBBB...........',
  '............kbBBBuk...........',
  '.............kkkkk............',
];

/** Berry bush 18x12 */
export const BUSH: readonly string[] = [
  '.......DDDD.......',
  '.....DDggggDD.....',
  '...DDgggglgggDD...',
  '..DgggglglgggggD..',
  '.DglgggggglggggGD.',
  '.DggggggggggggGGD.',
  '.DgggywgglgGlGGGD.',
  '.DlgggggggGGywGGD.',
  '.DgggggGlGGGGDGDD.',
  '.DgglgGGGGGGDGDDD.',
  '..DGgGGGGGGDDDDD..',
  '...DDDDDDDDDDDD...',
];

/** Large cloud 56x18 */
export const CLOUD_L: readonly string[] = [
  '...................hhhhhhhhhh...........................',
  '..................hehhhhhhhehh....hhehhh................',
  '.................hhhhhhhhhhhhhh.hhhhhhehhh..............',
  '................ehhhhehhhhhhhhhhhhhhhhhhhhh.............',
  '.........hhhhhe.hhhhhhehhhhhhhhhhehhhhhhhhhh............',
  '........hhhhhhhhehhhhhhhehhheehhhhhhhhhhhhhh............',
  '.......hhhhhhhhhehhhhhhehhhhhhhhhhhhhhhhhhhhhhehe.......',
  '......hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh.....',
  '.....hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh....',
  '.....hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh....',
  '.....hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh...',
  '.....hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh...',
  '.....ehhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhe...',
  '.....EehhhhhhhhhheehhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhE...',
  '......EehhhhhhhheEEeehhhhhhhhhhhhhhhhhhheeehhhhhhhhe....',
  '.......EehhhhhheE..EEeehhhhhhhhhhhhhheeeEEEeehhhheeE....',
  '........EeeeeeeE.....EEeeeeeeeeeeeeeeEEE...EEeeeeEE.....',
  '.........EEEEEE........EEEEEEEEEEEEEE........EEEE.......',
];

/** Medium cloud 38x13 */
export const CLOUD_M: readonly string[] = [
  '...............hhehhh.................',
  '.............hhhehhhhhh...............',
  '.............hhhhhehhhh..ehhhhe.......',
  '......hhhhhehhhhhehhhhhhhhhhhhhe......',
  '.....hhhhhhhhhhhhhhhhehhhhhhhhhhh.....',
  '....hhhhhhhhhhhhhhhhhhhhhhhhhhhhh.....',
  '....hhhhhhhhhhhhhhhhhhhhhhhhhhhhh.....',
  '....hhhhhhhhhhhhhhhhhhhhhhhhhhhhh.....',
  '....hhhhhhhhhhhhhhhhhhhhhhhhhhhhe.....',
  '....ehhhhhhhheehhhhhhhhhhhhhhhheE.....',
  '....EehhhhhheEEhhhhhhhhhheeeeeeE......',
  '.....EeeeeeeE..eeeeeeeeeeEEEEEE.......',
  '......EEEEEE...EEEEEEEEEE.............',
];

/** Small cloud 24x9 */
export const CLOUD_S: readonly string[] = [
  '..........hhhh..........',
  '.........hhehhh.........',
  '....hhhhhheehhehhhhh....',
  '...hhhhehhhhhhhhhhhhh...',
  '..hhhhhhhhhhhhhhhhhhhh..',
  '..hhhhhhhhhhhhhhhhhhhh..',
  '..ehhhhhhehhhhehhhhhhe..',
  '..EeeeeeeEeeeeEeeeeeeE..',
  '...EEEEEE.EEEE.EEEEEE...',
];

/** Brick wall tile 16x19: stone coping + 3 courses. Tiles horizontally. */
export const WALL_TILE: readonly string[] = [
  'hhhhhhhhhhhhhhhh',
  'eeeeeeeEeeeeeeeE',
  'eeeeeeeEeeeeeeeE',
  'EEEEEEEEEEEEEEEE',
  'bbbbbbbbbbbbbbbb',
  'oRRRrrrbooorrrrb',
  'RrrRrrrbrrrrRrrb',
  'rrrRrrrbrrrRrrrb',
  'RRRRRRRbRRRRRRRb',
  'bbbbbbbbbbbbbbbb',
  'rrrbRoorRrrbooor',
  'rrrbrrRrrrrbRrrr',
  'rrrbrrrrrrrbrRrr',
  'RRRbRRRRRRRbRRRR',
  'bbbbbbbbbbbbbbbb',
  'oRorrrrbooorrRrb',
  'rrrRrrrbrrrRrrrb',
  'rrrrrrrbrrrrrrrb',
  'RRRRRRRbRRRRRRRb',
];

/** Grass tuft 0 */
export const GRASS_0: readonly string[] = [
  '..l...l..',
  '.gl..lg..',
  '.glg.lgG.',
  'GgGgGgGGg',
];

/** Grass tuft 1 */
export const GRASS_1: readonly string[] = [
  '...l....',
  '.l.g.l..',
  '.gGg.gl.',
  'GgGGGgGG',
];

/** Grass tuft 2 */
export const GRASS_2: readonly string[] = [
  '.l...',
  'lg.l.',
  'gGlgG',
  'GGGGg',
];

/** Flower red */
export const FLOWER_R: readonly string[] = [
  '.r.',
  'ryr',
  '.r.',
  '.g.',
  '.G.',
];

/** Flower orange */
export const FLOWER_Y: readonly string[] = [
  '.o.',
  'oyo',
  '.o.',
  '.g.',
  '.G.',
];

