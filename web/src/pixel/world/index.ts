import { createOfficeScene } from './office';
import { createOutdoorScene } from './outdoor';
import type { SceneRenderer } from './draw';

export type SceneName = 'meadow' | 'office' | 'night';
export const SCENES: readonly SceneName[] = ['meadow', 'office', 'night'];

/** Build a scene for a logical canvas size. Expensive (pre-renders layers): call on resize, not per frame. */
export function createScene(name: SceneName, w: number, h: number): SceneRenderer {
  if (name === 'office') return createOfficeScene(w, h);
  return createOutdoorScene(name === 'night' ? 'night' : 'day', w, h);
}

export { worldSize } from './math';
export type { WorldSize } from './math';
export type { SceneRenderer, Pointer } from './draw';
