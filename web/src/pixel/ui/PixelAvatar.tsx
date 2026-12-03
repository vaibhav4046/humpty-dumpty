import { useEffect, useRef } from 'react';
import { ctx2d, makeSurface } from '../grid';
import { CHARACTERS, canvasSize, computeFrame, renderFrame } from '../sprites';
import type { Who } from '../sprites';
import { PAD } from '../sprites/render';
import { cx } from './cx';
import './surfaces.css';

export interface PixelAvatarProps {
  /** Show a character's face. Without it, initials from `name` are shown. */
  who?: Who;
  name?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SCALE = { sm: 2, md: 3, lg: 4 } as const;
const CROP_W = 25;
const CROP_H = 26;
/** Source rows (in character pixels) that frame each face. */
const CROP_Y: Record<Who, number> = { humpty: 1, dumpty: 0 };
const FACE_BG: Record<Who, string> = { humpty: 'var(--px-sky-light)', dumpty: 'var(--px-leaf)' };
const INITIAL_BGS = ['var(--px-leaf)', 'var(--px-sky-light)', 'var(--px-blush)', 'var(--px-gold)', 'var(--px-cream)'] as const;

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const letters = words.length === 1 ? [...words[0]].slice(0, 2) : [[...words[0]][0], [...words[words.length - 1]][0]];
  return letters.join('').toUpperCase();
}

function bgFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return INITIAL_BGS[h % INITIAL_BGS.length];
}

/** Square portrait: Humpty or Dumpty's face, or initials. */
export function PixelAvatar({ who, name = '', size = 'md', className }: PixelAvatarProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const scale = SCALE[size];
  const px = CROP_W * scale;

  useEffect(() => {
    const canvas = ref.current;
    if (!who || !canvas) return;
    const def = CHARACTERS[who];
    const full = canvasSize(def, 1);
    const tmp = makeSurface(full.width, full.height);
    renderFrame(ctx2d(tmp), def, computeFrame({ state: 'idle', t: 1000, defaultBrows: def.defaultBrows }), 1);
    const ctx = ctx2d(canvas);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(tmp, PAD.l, PAD.t + CROP_Y[who], CROP_W, CROP_H, 0, 0, CROP_W * scale, CROP_H * scale);
  }, [who, scale]);

  const label = name || (who === 'humpty' ? 'Humpty' : who === 'dumpty' ? 'Dumpty' : 'User');
  return (
    <span className={cx('px-avatar', className)} style={{ width: px, height: CROP_H * scale, background: who ? FACE_BG[who] : bgFor(name), fontSize: scale * 5 + 2 }} role="img" aria-label={label}>
      {who ? <canvas ref={ref} width={px} height={CROP_H * scale} style={{ width: px, height: CROP_H * scale }} /> : <span aria-hidden="true">{initialsOf(name)}</span>}
    </span>
  );
}
