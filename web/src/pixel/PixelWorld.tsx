import { useEffect, useRef, useState } from 'react';
import { ctx2d } from './grid';
import { useFrameLoop, useReducedMotion } from './hooks';
import { createScene, worldSize } from './world';
import type { SceneName, SceneRenderer, WorldSize } from './world';

export interface PixelWorldProps {
  scene?: SceneName;
  className?: string;
}

const WORLD_FPS = 30;
const POINTER_RANGE = 1; // parallax is range * layer depth logical px
const POINTER_EASE = 0.08;

function currentSize(): WorldSize {
  return worldSize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
}

/**
 * Fixed full-viewport pixel scene behind the app (z-index -1, ignores pointer events).
 * Logical resolution is 320x180 (more where the viewport is bigger), scaled by an integer so pixels stay square.
 */
export function PixelWorld({ scene = 'meadow', className }: PixelWorldProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const [size, setSize] = useState<WorldSize>(currentSize);
  const renderer = useRef<SceneRenderer | null>(null);
  const pointer = useRef({ tx: 0, ty: 0, x: 0, y: 0 });
  const clock = useRef(0);

  useEffect(() => {
    let timer = 0;
    const onResize = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSize(currentSize()), 120);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    if (reduced) return;
    const onMove = (e: PointerEvent) => {
      pointer.current.tx = (e.clientX / window.innerWidth - 0.5) * 2 * POINTER_RANGE;
      pointer.current.ty = (e.clientY / window.innerHeight - 0.5) * 2 * POINTER_RANGE;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [reduced]);

  const paint = (t: number) => {
    const canvas = ref.current;
    const scn = renderer.current;
    if (!canvas || !scn) return;
    const p = pointer.current;
    p.x += (p.tx - p.x) * POINTER_EASE;
    p.y += (p.ty - p.y) * POINTER_EASE;
    clock.current = t;
    scn.draw(ctx2d(canvas), t, { x: p.x, y: p.y });
  };

  // Rebuild (expensive) only when the scene or size changes; repaint immediately so there is no blank frame.
  useEffect(() => {
    renderer.current = createScene(scene, size.w, size.h);
    paint(reduced ? 0 : clock.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, size, reduced]);

  useFrameLoop(paint, WORLD_FPS, !reduced);

  return (
    <canvas
      ref={ref}
      className={className}
      aria-hidden="true"
      width={size.w}
      height={size.h}
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        zIndex: -1,
        pointerEvents: 'none',
        width: size.w * size.cssScale,
        height: size.h * size.cssScale,
        imageRendering: 'pixelated',
      }}
    />
  );
}
