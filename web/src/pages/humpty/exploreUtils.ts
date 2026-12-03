import type { FeedItem } from '../../api';

export const BUCKETS = ['Today', 'Yesterday', 'This week', 'Earlier'] as const;

export function groupByBucket(items: FeedItem[]): Array<{ bucket: string; items: FeedItem[] }> {
  return BUCKETS.map((bucket) => ({ bucket, items: items.filter((i) => i.bucket === bucket) })).filter((g) => g.items.length > 0);
}

/** Id of the item `step` away from `current` in list order, clamped; first item when nothing is selected. */
export function stepId(ids: string[], current: string | null, step: 1 | -1): string | null {
  if (!ids.length) return null;
  const i = current ? ids.indexOf(current) : -1;
  if (i < 0) return ids[step === 1 ? 0 : ids.length - 1];
  return ids[Math.max(0, Math.min(ids.length - 1, i + step))];
}

/** After removing `id`, which id should be selected next (the one that slides into its place, else the previous). */
export function idAfterRemoval(ids: string[], id: string): string | null {
  const i = ids.indexOf(id);
  if (i < 0) return ids[0] ?? null;
  return ids[i + 1] ?? ids[i - 1] ?? null;
}

export const isTypingTarget = (el: EventTarget | null): boolean => {
  const e = el as HTMLElement | null;
  if (!e || !e.tagName) return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || e.isContentEditable === true;
};

export const safeHttpUrl = (u: string): string | null => (/^https?:\/\//i.test(u) ? u : null);

export function formatRange(min: number, max: number, currency: string): string {
  const f = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const sym = ({ GBP: '£', USD: '$', EUR: '€' } as Record<string, string>)[currency] ?? `${currency} `;
  return `${sym}${f(min)}–${sym}${f(max)}`;
}
