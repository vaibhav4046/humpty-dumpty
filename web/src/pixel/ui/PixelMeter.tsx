import { cx } from './cx';
import './controls.css';

export interface PixelMeterProps {
  value: number;
  max?: number;
  /** Number of blocks in the bar. */
  segments?: number;
  /** Accessible name, also shown beside the bar unless hideLabel. */
  label: string;
  hideLabel?: boolean;
  showValue?: boolean;
  tone?: 'good' | 'gold' | 'info' | 'bad';
  className?: string;
}

/** Filled block count for a value, rounded to the nearest segment and clamped to the bar. */
export function filledSegments(value: number, max: number, segments: number): number {
  if (!Number.isFinite(value) || max <= 0 || segments <= 0) return 0;
  return Math.round((Math.min(max, Math.max(0, value)) / max) * segments);
}

/** Segmented bar for fit %, profile completeness and similar. role="meter" with full aria values. */
export function PixelMeter({ value, max = 100, segments = 10, label, hideLabel = false, showValue = true, tone = 'good', className }: PixelMeterProps) {
  const clamped = Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;
  const on = filledSegments(value, max, segments);
  const pct = max > 0 ? Math.round((clamped / max) * 100) : 0;
  return (
    <div className={cx('px-meter', tone !== 'good' && `px-meter--${tone}`, className)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={clamped} aria-valuetext={`${pct}%`}>
      <span className={hideLabel ? 'px-sr-only' : 'px-meter__label'}>{label}</span>
      <span className="px-meter__bar" aria-hidden="true">
        {Array.from({ length: segments }, (_, i) => (
          <span key={i} className="px-meter__seg" data-on={i < on} />
        ))}
      </span>
      {showValue && (
        <span className="px-meter__value" aria-hidden="true">
          {pct}%
        </span>
      )}
    </div>
  );
}
