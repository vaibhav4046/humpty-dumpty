import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { cx } from './cx';
import './surfaces.css';

export type ToastTone = 'info' | 'success' | 'warn' | 'error';

export interface ToastOptions {
  title?: string;
  message: string;
  tone?: ToastTone;
  /** Milliseconds before it disappears; 0 keeps it until dismissed. Default 5000. */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
}

const GLYPH: Record<ToastTone, string> = { info: 'i', success: '+', warn: '!', error: 'x' };
const DEFAULT_MS = 5000;
const MAX_TOASTS = 5;

export interface PixelToastProps extends ToastOptions {
  onDismiss: () => void;
}

/** One toast. Errors use role="alert" (assertive); everything else role="status" (polite). */
export function PixelToast({ title, message, tone = 'info', duration = DEFAULT_MS, onDismiss }: PixelToastProps) {
  const timer = useRef(0);
  const start = useCallback(() => {
    window.clearTimeout(timer.current);
    if (duration > 0) timer.current = window.setTimeout(onDismiss, duration);
  }, [duration, onDismiss]);
  const stop = () => window.clearTimeout(timer.current);

  useEffect(() => {
    start();
    return stop;
  }, [start]);

  return (
    <div className={cx('px-toast', `px-toast--${tone}`)} role={tone === 'error' ? 'alert' : 'status'} onMouseEnter={stop} onMouseLeave={start} onFocus={stop} onBlur={start}>
      <span className="px-toast__icon" aria-hidden="true">
        {GLYPH[tone]}
      </span>
      <div className="px-toast__body">
        {title && <div className="px-toast__title">{title}</div>}
        <div className="px-toast__msg">{message}</div>
      </div>
      <button type="button" className="px-toast__close" aria-label="Dismiss notification" onClick={onDismiss}>
        x
      </button>
    </div>
  );
}

export interface ToastApi {
  /** Show a toast. Returns its id for dismiss(). */
  toast: (opts: ToastOptions | string) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function PixelToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<readonly ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setItems((cur) => cur.filter((t) => t.id !== id)), []);
  const toast = useCallback((opts: ToastOptions | string) => {
    const id = nextId.current++;
    const item: ToastItem = { id, ...(typeof opts === 'string' ? { message: opts } : opts) };
    setItems((cur) => [...cur, item].slice(-MAX_TOASTS));
    return id;
  }, []);
  const api = useMemo<ToastApi>(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="px-toasts" role="region" aria-label="Notifications">
        {items.map((t) => (
          <PixelToast key={t.id} {...t} onDismiss={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Imperative toasts: const { toast } = usePixelToast(); toast({ message: 'Saved', tone: 'success' }). */
export function usePixelToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('usePixelToast must be used inside <PixelToastProvider>');
  return api;
}
