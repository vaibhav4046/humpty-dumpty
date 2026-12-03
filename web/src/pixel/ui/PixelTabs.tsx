import { useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { cx } from './cx';
import './controls.css';

export interface PixelTabItem {
  id: string;
  label: ReactNode;
  content: ReactNode;
  disabled?: boolean;
}

export interface PixelTabsProps {
  tabs: readonly PixelTabItem[];
  /** Controlled selection. */
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  /** Accessible name for the tab list. */
  label: string;
  className?: string;
}

/** Index of the next enabled tab from `from` moving by `step` (wraps), or -1 when none are enabled. */
export function nextEnabledIndex(tabs: readonly { disabled?: boolean }[], from: number, step: 1 | -1): number {
  const n = tabs.length;
  for (let i = 1; i <= n; i++) {
    const idx = (((from + step * i) % n) + n) % n;
    if (!tabs[idx].disabled) return idx;
  }
  return -1;
}

/** Tabs with roving tabindex: arrows, Home and End move and activate. */
export function PixelTabs({ tabs, value, defaultValue, onChange, label, className }: PixelTabsProps) {
  const base = useId();
  const [inner, setInner] = useState(defaultValue ?? tabs.find((t) => !t.disabled)?.id ?? '');
  const selected = value ?? inner;
  const refs = useRef(new Map<string, HTMLButtonElement>());

  const select = (id: string) => {
    if (value === undefined) setInner(id);
    onChange?.(id);
    refs.current.get(id)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.findIndex((t) => t.id === selected);
    let target = -1;
    if (e.key === 'ArrowRight') target = nextEnabledIndex(tabs, at, 1);
    else if (e.key === 'ArrowLeft') target = nextEnabledIndex(tabs, at, -1);
    else if (e.key === 'Home') target = nextEnabledIndex(tabs, -1, 1);
    else if (e.key === 'End') target = nextEnabledIndex(tabs, tabs.length, -1);
    else return;
    e.preventDefault();
    if (target >= 0) select(tabs[target].id);
  };

  const active = tabs.find((t) => t.id === selected);
  return (
    <div className={cx('px-tabs', className)}>
      <div className="px-tabs__list" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              if (el) refs.current.set(t.id, el);
              else refs.current.delete(t.id);
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${t.id}`}
            aria-selected={t.id === selected}
            aria-controls={`${base}-panel-${t.id}`}
            tabIndex={t.id === selected ? 0 : -1}
            disabled={t.disabled}
            className="px-tabs__tab"
            onClick={() => select(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {active && (
        <div key={active.id} role="tabpanel" id={`${base}-panel-${active.id}`} aria-labelledby={`${base}-tab-${active.id}`} tabIndex={0} className="px-tabs__panel">
          {active.content}
        </div>
      )}
    </div>
  );
}
