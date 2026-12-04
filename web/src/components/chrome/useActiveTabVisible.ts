import { useEffect } from 'react';

/** The app tab bar scrolls sideways on phones; keep the selected tab inside the visible strip when it changes. */
export function useActiveTabVisible(): void {
  useEffect(() => {
    const main = document.getElementById('main');
    if (!main) return;
    let last: Element | null = null;
    const check = () => {
      const tab = main.querySelector('.tabbar [aria-selected="true"]');
      if (!tab || tab === last) return;
      last = tab;
      const bar = tab.parentElement;
      if (!bar || bar.scrollWidth <= bar.clientWidth) return;
      const t = tab.getBoundingClientRect();
      const b = bar.getBoundingClientRect();
      if (t.left < b.left) bar.scrollLeft -= b.left - t.left + 8;
      else if (t.right > b.right) bar.scrollLeft += t.right - b.right + 8;
    };
    const mo = new MutationObserver(check);
    mo.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
    check();
    return () => mo.disconnect();
  }, []);
}
