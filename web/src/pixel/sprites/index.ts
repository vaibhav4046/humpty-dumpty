import { DUMPTY } from './dumpty';
import { HUMPTY } from './humpty';
import type { CharacterDef, Who } from './types';

export const CHARACTERS: Readonly<Record<Who, CharacterDef>> = { humpty: HUMPTY, dumpty: DUMPTY };

export { HUMPTY, DUMPTY };
export * from './types';
export { computeFrame, frameKey, SPRITE_FPS, FRAME_MS, syntheticMouth } from './animate';
export type { FrameSpec, FrameInput, Extra } from './animate';
export { renderFrame, canvasSize, PAD } from './render';
export * from './props';
export * from './extras';
export { HORSE_FRAMES } from './horse';
export { TREE, BUSH, CLOUD_L, CLOUD_M, CLOUD_S, WALL_TILE, GRASS_0, GRASS_1, GRASS_2, FLOWER_R, FLOWER_Y } from './world';
