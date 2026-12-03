import { useId } from 'react';
import type { ReactNode } from 'react';
import { cx } from './cx';
import './controls.css';

export interface FieldChrome {
  /** Visible label (required for accessibility). */
  label: string;
  hideLabel?: boolean;
  hint?: string;
  error?: string;
}

interface FieldProps extends FieldChrome {
  id?: string;
  className?: string;
  children: (a: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}

/** Shared label / hint / error wiring for PixelInput and PixelTextarea. */
export function PixelField({ id, label, hideLabel, hint, error, className, children }: FieldProps) {
  const auto = useId();
  const fid = id ?? auto;
  const hintId = hint ? `${fid}-hint` : undefined;
  const errId = error ? `${fid}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('px-field', className)}>
      <label htmlFor={fid} className={hideLabel ? 'px-sr-only' : 'px-field__label'}>
        {label}
      </label>
      {children({ id: fid, describedBy, invalid: Boolean(error) })}
      {hint && (
        <span id={hintId} className="px-field__hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={errId} className="px-field__error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
