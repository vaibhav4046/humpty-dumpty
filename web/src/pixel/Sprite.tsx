import { useEffect, useRef } from 'react';
import { ctx2d } from './grid';
import { useFrameLoop, useReducedMotion } from './hooks';
import { CHARACTERS, SPRITE_FPS, canvasSize, computeFrame, frameKey, renderFrame } from './sprites';
import type { SpriteState, Who } from './sprites';

export interface SpriteProps {
  who: Who;
  state?: SpriteState;
  /** 0..1 mouth opening, used while `state="talking"`. Omit for a synthetic talking rhythm. */
  mouth?: number;
  /** Integer pixel scale (each logical pixel becomes scale x scale screen pixels). */
  scale?: number;
  className?: string;
  /** Accessible name; defaults to "Humpty" / "Dumpty". */
  label?: string;
}

const BLINK_OFFSET: Record<Who, number> = { humpty: 0, dumpty: 1300 };

/** Humpty or Dumpty on a canvas. Animates at 12fps, pauses with the tab, static under reduced motion. */
export function Sprite({ who, state = 'idle', mouth, scale = 4, className, label }: SpriteProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const intScale = Math.max(1, Math.round(scale));
  const def = CHARACTERS[who];
  const { width, height } = canvasSize(def, intScale);
  const mouthRef = useRef(mouth);
  mouthRef.current = mouth;
  const lastKey = useRef('');

  const draw = (t: number) => {
    const canvas = ref.current;
    if (!canvas) return;
    const spec = computeFrame({ state, t, mouth: mouthRef.current, defaultBrows: def.defaultBrows, blinkOffset: BLINK_OFFSET[who], still: reduced });
    const key = frameKey(spec);
    if (key === lastKey.current) return;
    lastKey.current = key;
    renderFrame(ctx2d(canvas), def, spec, intScale);
  };

  // Resizing a canvas wipes it, so force a repaint whenever these change.
  useEffect(() => {
    lastKey.current = '';
    draw(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who, state, intScale, reduced, reduced ? mouth : null]);

  useFrameLoop(draw, SPRITE_FPS, !reduced);

  return (
    <canvas
      ref={ref}
      className={className}
      width={width}
      height={height}
      role="img"
      aria-label={label ?? (who === 'humpty' ? 'Humpty' : 'Dumpty')}
      style={{ width, height, imageRendering: 'pixelated' }}
    />
  );
}
