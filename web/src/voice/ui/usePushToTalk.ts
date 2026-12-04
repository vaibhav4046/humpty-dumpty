import { useEffect } from 'react';

const INTERACTIVE = 'input, textarea, select, button, a, [contenteditable="true"], [role="textbox"]';

/** True when a Space press would belong to something the user is operating (typing, a button, a link). */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(INTERACTIVE) !== null;
}

/**
 * Push-to-talk. While `enabled` (and the voice session is running) the mic is muted, and holding Space unmutes it.
 * Space is ignored while focus is in a field or on a button, so typing and the button's own keyboard use keep working.
 * Opt-in on purpose: single-key shortcuts must be switchable (WCAG 2.1.4). The on-screen "Hold to talk" button
 * (VoiceControls) does the same with a pointer, Space or Enter.
 */
export function usePushToTalk(enabled: boolean, setMicMuted: (muted: boolean) => void): void {
  useEffect(() => {
    if (!enabled) return;
    setMicMuted(true);
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isInteractiveTarget(e.target)) return;
      e.preventDefault();
      setMicMuted(false);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setMicMuted(true);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      setMicMuted(false);
    };
  }, [enabled, setMicMuted]);
}
