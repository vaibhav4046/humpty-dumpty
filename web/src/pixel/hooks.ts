import { useEffect, useRef, useState } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches;
}

/** True when the user asks the OS for less motion. Re-renders on change. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(QUERY);
    const onChange = () => setReduced(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/** Time only moves forward. The first rAF timestamp can precede performance.now(), which made elapsed negative and array lookups undefined. */
export function advance(elapsed: number, now: number, prev: number): number {
  return elapsed + Math.max(0, now - prev);
}

/**
 * requestAnimationFrame loop capped at `fps`. Pauses while the tab is hidden.
 * `cb` receives milliseconds since the loop started (hidden time excluded).
 */
export function useFrameLoop(cb: (elapsedMs: number) => void, fps: number, active: boolean): void {
  const cbRef = useRef(cb);
  cbRef.current = cb;
  useEffect(() => {
    if (!active) return;
    const step = 1000 / fps;
    let raf = 0;
    let last = -Infinity;
    let elapsed = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (document.hidden) {
        prev = now;
        return;
      }
      elapsed = advance(elapsed, now, prev);
      prev = now;
      if (elapsed - last < step) return;
      last = elapsed;
      cbRef.current(elapsed);
    };
    const onVisibility = () => {
      prev = performance.now();
    };
    document.addEventListener('visibilitychange', onVisibility);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fps, active]);
}
