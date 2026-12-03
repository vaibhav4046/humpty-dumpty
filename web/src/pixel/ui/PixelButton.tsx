import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';
import './controls.css';

export type PixelButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface PixelButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: PixelButtonVariant;
  size?: 'sm' | 'md';
  /** Shows a blinking block and sets aria-busy; the button stays in layout but ignores clicks. */
  loading?: boolean;
}

/** Chunky button: 2px press-down, visible two-tone focus ring, real <button> semantics. */
export function PixelButton({ variant = 'primary', size = 'md', loading = false, className, children, disabled, type = 'button', onClick, ...rest }: PixelButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled}
      aria-busy={loading || undefined}
      className={cx('px-btn', `px-btn--${variant}`, size === 'sm' && 'px-btn--sm', className)}
      onClick={loading ? undefined : onClick}
    >
      {loading && <span className="px-btn__spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
