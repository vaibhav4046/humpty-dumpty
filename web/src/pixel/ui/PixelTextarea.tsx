import type { TextareaHTMLAttributes } from 'react';
import { PixelField } from './PixelField';
import type { FieldChrome } from './PixelField';

export interface PixelTextareaProps extends FieldChrome, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'> {
  /** Class for the wrapper. */
  className?: string;
}

export function PixelTextarea({ label, hideLabel, hint, error, className, id, rows = 5, ...rest }: PixelTextareaProps) {
  return (
    <PixelField id={id} label={label} hideLabel={hideLabel} hint={hint} error={error} className={className}>
      {(f) => <textarea {...rest} rows={rows} id={f.id} className="px-field__control" aria-describedby={f.describedBy} aria-invalid={f.invalid || undefined} />}
    </PixelField>
  );
}
