import type { InputHTMLAttributes } from 'react';
import { PixelField } from './PixelField';
import type { FieldChrome } from './PixelField';

export interface PixelInputProps extends FieldChrome, Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  /** Class for the wrapper. */
  className?: string;
}

export function PixelInput({ label, hideLabel, hint, error, className, id, ...rest }: PixelInputProps) {
  return (
    <PixelField id={id} label={label} hideLabel={hideLabel} hint={hint} error={error} className={className}>
      {(f) => <input {...rest} id={f.id} className="px-field__control" aria-describedby={f.describedBy} aria-invalid={f.invalid || undefined} />}
    </PixelField>
  );
}
