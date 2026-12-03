import { useEffect, useRef } from 'react';
import { canvasOf, ctx2d } from './grid';
import type { Rows } from './grid';
import { useFrameLoop, useReducedMotion } from './hooks';
import { BRIEFCASE, BUSH, CLOUD_M, COIN_FRAMES, CROWN, ENVELOPE, FIREFLY_FRAMES, FLOWER_R, HORSE_FRAMES, TREE } from './sprites';

export type PropName = 'crown' | 'envelope' | 'briefcase' | 'coin' | 'firefly' | 'horse' | 'tree' | 'bush' | 'cloud' | 'flower';

const FRAMES: Readonly<Record<PropName, readonly Rows[]>> = {
  crown: [CROWN],
  envelope: [ENVELOPE],
  briefcase: [BRIEFCASE],
  coin: COIN_FRAMES,
  firefly: [FIREFLY_FRAMES[0], FIREFLY_FRAMES[1], FIREFLY_FRAMES[2], FIREFLY_FRAMES[1]],
  horse: HORSE_FRAMES,
  tree: [TREE],
  bush: [BUSH],
  cloud: [CLOUD_M],
  flower: [FLOWER_R],
};

/** Frames per second for the props that animate. */
const FPS: Partial<Record<PropName, number>> = { coin: 8, firefly: 4, horse: 7 };

export interface PixelPropProps {
  name: PropName;
  scale?: number;
  /** Animate (coin spins, horse walks, firefly glows). Ignored under reduced motion. */
  animate?: boolean;
  className?: string;
  /** Accessible name; omit for decorative use (the canvas is then aria-hidden). */
  label?: string;
}

/** A small pixel prop drawn crisply at an integer scale: crown, envelope, briefcase, coin, horse... */
export function PixelProp({ name, scale = 4, animate = true, className, label }: PixelPropProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const frames = FRAMES[name];
  const first = canvasOf(frames[0]);
  const s = Math.max(1, Math.round(scale));
  const fps = FPS[name];

  const draw = (frame: number) => {
    const canvas = ref.current;
    if (!canvas) return;
    const src = canvasOf(frames[frame % frames.length]);
    const ctx = ctx2d(canvas);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(src, 0, 0, src.width, src.height, 0, 0, src.width * s, src.height * s);
  };

  useEffect(() => draw(0));
  const live = animate && !reduced && fps !== undefined && frames.length > 1;
  useFrameLoop((ms) => draw(Math.floor((ms / 1000) * (fps ?? 1))), fps ?? 1, live);

  return (
    <canvas
      ref={ref}
      className={className}
      width={first.width * s}
      height={first.height * s}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ width: first.width * s, height: first.height * s, imageRendering: 'pixelated' }}
    />
  );
}
