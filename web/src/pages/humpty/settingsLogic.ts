// Pure helpers for the Settings tab: what changed, and is it valid to send.
import type { AdminSettings, SettingsPatch, UserSettings } from '../../api.candidate';

export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Only the keys that differ, in the shape PATCH /api/settings expects. Empty object = nothing to save. */
export function diffSettings(base: UserSettings, next: UserSettings): SettingsPatch {
  const out: SettingsPatch = {};
  const ap = (Object.keys(next.autopilot) as Array<keyof UserSettings['autopilot']>).filter((k) => base.autopilot[k] !== next.autopilot[k]);
  if (ap.length) out.autopilot = Object.fromEntries(ap.map((k) => [k, next.autopilot[k]]));
  const n: NonNullable<SettingsPatch['notifications']> = {};
  if (base.notifications.digest !== next.notifications.digest) n.digest = next.notifications.digest;
  if (base.notifications.minFit !== next.notifications.minFit) n.minFit = next.notifications.minFit;
  if (base.notifications.channel !== next.notifications.channel) n.channel = next.notifications.channel;
  const q = (Object.keys(next.notifications.quietHours) as Array<keyof UserSettings['notifications']['quietHours']>)
    .filter((k) => base.notifications.quietHours[k] !== next.notifications.quietHours[k]);
  if (q.length) n.quietHours = Object.fromEntries(q.map((k) => [k, next.notifications.quietHours[k]]));
  if (Object.keys(n).length) out.notifications = n;
  const f: NonNullable<SettingsPatch['feed']> = {};
  if (base.feed.hideOlderThanDays !== next.feed.hideOlderThanDays) f.hideOlderThanDays = next.feed.hideOlderThanDays;
  if (base.feed.exploration !== next.feed.exploration) f.exploration = next.feed.exploration;
  if (base.feed.learnedRanking !== next.feed.learnedRanking) f.learnedRanking = next.feed.learnedRanking;
  if (Object.keys(f).length) out.feed = f;
  return out;
}

/** "" -> null (no limit); whole days 1..365 -> number; anything else -> undefined (invalid). */
export function parseHideDays(raw: string): number | null | undefined {
  const t = raw.trim();
  if (t === '') return null;
  if (!/^\d{1,3}$/.test(t)) return undefined;
  const n = Number(t);
  return n >= 1 && n <= 365 ? n : undefined;
}

/** First problem with a draft, as a sentence, or '' when it is fine to save. */
export function settingsProblem(s: UserSettings, hideRaw: string): string {
  const qh = s.notifications.quietHours;
  if (qh.enabled && (!HHMM.test(qh.start) || !HHMM.test(qh.end))) return 'Quiet hours need times like 22:00 and 08:00.';
  if (qh.enabled && qh.start === qh.end) return 'Quiet hours start and end are the same, so they would cover nothing.';
  if (parseHideDays(hideRaw) === undefined) return 'Hide jobs older than: type a whole number of days from 1 to 365, or leave it empty.';
  return '';
}

export function adminProblem(a: AdminSettings): string {
  if (!Number.isFinite(a.scanEveryHours) || a.scanEveryHours < 0 || a.scanEveryHours > 168) return 'Scan every: a number of hours from 0 (off) to 168.';
  return '';
}

export const DIGEST_LABEL = { off: 'Never notify me', daily: 'At most once a day', weekly: 'At most once a week' } as const;
export const FIT_LABEL = { Excellent: 'Excellent only', Strong: 'Strong or better', Good: 'Good or better' } as const;
