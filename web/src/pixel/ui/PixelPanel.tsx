import { useId } from 'react';
import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';
import './surfaces.css';

export interface PixelPanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** Text for the title tab that sits on the panel's top edge. */
  title?: ReactNode;
  titleAs?: 'h2' | 'h3' | 'h4' | 'p';
  /** id for the title element (defaults to a generated one). */
  titleId?: string;
  as?: 'section' | 'div' | 'aside' | 'article';
  tone?: 'ivory' | 'cream' | 'glass' | 'dark';
}

/** Surface with a chunky notched border, bevel, hard shadow and an optional title tab. */
export function PixelPanel({ title, titleAs = 'h3', titleId, as: Tag = 'section', tone = 'ivory', className, children, ...rest }: PixelPanelProps) {
  const autoId = useId();
  const tid = titleId ?? autoId;
  const Title = titleAs;
  return (
    <Tag {...rest} aria-labelledby={title ? tid : rest['aria-labelledby']} className={cx('px-panel', tone !== 'ivory' && `px-panel--${tone}`, tone === 'dark' && 'px-dark', className)}>
      {title ? (
        <Title id={tid} className="px-panel__tab">
          {title}
        </Title>
      ) : null}
      {children}
    </Tag>
  );
}
