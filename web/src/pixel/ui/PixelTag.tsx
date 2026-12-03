import type { HTMLAttributes } from 'react';
import { cx } from './cx';
import './controls.css';

export interface PixelTagProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: 'neutral' | 'good' | 'info' | 'warn' | 'bad' | 'night';
}

/** Small label chip. Colour is never the only signal: keep the text meaningful. */
export function PixelTag({ tone = 'neutral', className, ...rest }: PixelTagProps) {
  return <span {...rest} className={cx('px-tag', tone !== 'neutral' && `px-tag--${tone}`, className)} />;
}
