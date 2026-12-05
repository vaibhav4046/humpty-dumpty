import type { TrackerItemX } from '../../api.candidate';

/** ISO -> the value an <input type="date"> shows ('' when unset). UTC, so it never shifts a day across time zones. */
export const toDateInput = (iso: string | null): string => (iso && Number.isFinite(Date.parse(iso)) ? new Date(iso).toISOString().slice(0, 10) : '');

/** <input type="date"> value -> ISO at 09:00 UTC that day; '' clears the date (null). */
export const fromDateInput = (v: string): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T09:00:00.000Z` : null);

/** One plain line about where an application stands in time. */
export function timeline(i: Pick<TrackerItemX, 'appliedAt' | 'nextActionAt' | 'followUpDue'>, fmt: (iso: string) => string): string {
  const bits: string[] = [];
  if (i.appliedAt) bits.push(`applied ${fmt(i.appliedAt)}`);
  if (i.nextActionAt) bits.push(i.followUpDue ? `follow-up due since ${fmt(i.nextActionAt)}` : `follow up ${fmt(i.nextActionAt)}`);
  return bits.join(' · ');
}
