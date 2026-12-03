/** Tiny debug logger, enabled with `localStorage.setItem('hd:debug', '1')`. */
function enabled(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('hd:debug') === '1';
  } catch {
    return false;
  }
}

export function dbg(scope: string, ...args: unknown[]): void {
  if (enabled()) console.debug(`[voice:${scope}]`, ...args);
}
