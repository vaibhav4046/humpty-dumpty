import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { PixelButton } from './PixelButton';
import { PixelPanel } from './PixelPanel';
import { cx } from './cx';
import './surfaces.css';

export interface PixelDialogProps {
  open: boolean;
  /** Called on Esc, the close button, and (unless disabled) a click on the backdrop. */
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Buttons row, right aligned. */
  footer?: ReactNode;
  closeOnBackdrop?: boolean;
  tone?: 'ivory' | 'cream' | 'dark';
  className?: string;
}

/**
 * Modal built on the native <dialog>: the browser traps focus inside, makes the page inert, handles Esc
 * and returns focus to the opener. Put `autoFocus` on the control that should receive focus first.
 */
export function PixelDialog({ open, onClose, title, children, footer, closeOnBackdrop = true, tone = 'ivory', className }: PixelDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={cx('px-dialog', className)}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <PixelPanel title={title} titleAs="h2" titleId={titleId} tone={tone} className="px-dialog__panel" aria-modal="true">
        <PixelButton variant="ghost" size="sm" aria-label="Close dialog" onClick={onClose} style={{ position: 'absolute', top: 4, right: 4 }}>
          X
        </PixelButton>
        <div className="px-dialog__body">{children}</div>
        {footer ? <div className="px-dialog__footer">{footer}</div> : null}
      </PixelPanel>
    </dialog>
  );
}
