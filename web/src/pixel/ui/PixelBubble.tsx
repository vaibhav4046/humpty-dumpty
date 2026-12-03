import type { ReactNode } from 'react';
import { cx } from './cx';
import './surfaces.css';

export interface PixelBubbleProps {
  /** Which side of the conversation: agent bubbles tail left, user bubbles tail right. */
  from?: 'agent' | 'user';
  /** Speaker name shown in small type above the text. */
  name?: string;
  /** Show animated typing dots instead of children. */
  typing?: boolean;
  /** Optional avatar or sprite shown beside the bubble. */
  avatar?: ReactNode;
  children?: ReactNode;
  className?: string;
}

/** Chat bubble with a stepped speech tail. Put them in a role="log" container for screen readers. */
export function PixelBubble({ from = 'agent', name, typing = false, avatar, children, className }: PixelBubbleProps) {
  return (
    <div className={cx('px-bubble-row', from === 'user' && 'px-bubble-row--user', className)}>
      {avatar}
      <div className={cx('px-bubble', `px-bubble--${from}`)}>
        {name && <span className="px-bubble__name">{name}</span>}
        {typing ? (
          <span className="px-bubble__dots" role="status" aria-label={`${name ?? 'Agent'} is typing`}>
            <i />
            <i />
            <i />
          </span>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
