// Customisation: per-user settings (stored as one validated JSON blob per user) and operator settings (instance_settings key/value).
// Every read is tolerant (missing or stale keys fall back to the defaults below), every write is validated.
import { z } from 'zod';
import type { User } from '../../shared/types.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { FEEDS } from './ingest/aggregators.ts';

export const SETTINGS_VERSION = 1;

// ---------------------------------------------------------------- per-user

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use 24-hour HH:MM');

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
const timeZone = z.string().max(64).refine(isTimeZone, 'unknown time zone (use an IANA name such as Europe/London)');

const quietHours = z.object({ enabled: z.boolean(), start: hhmm, end: hhmm, timezone: timeZone });
const notifications = z.object({
  digest: z.enum(['off', 'daily', 'weekly']),
  minFit: z.enum(['Excellent', 'Strong', 'Good']),
  channel: z.enum(['in-app', 'email']),
  quietHours,
});
const feed = z.object({ hideOlderThanDays: z.number().int().min(1).max(365).nullable(), exploration: z.boolean(), learnedRanking: z.boolean() });
/**
 * Autopilot actions, each opt-in and none of them ever applies, sends or contacts anyone:
 * tailorTop = pre-draft a tailored CV + cover letter for up to N top new matches (saved as drafts to review; daily cap in drafts.ts),
 * checkLiveness = check (cached, public pages only) that a top match is still open before telling you, autoTrackSaved = put jobs you
 * liked on your tracker as "saved".
 */
const autopilot = z.object({ enabled: z.boolean(), tailorTop: z.number().int().min(0).max(3), checkLiveness: z.boolean(), autoTrackSaved: z.boolean() });
const hiring = z.object({ blindFirst: z.boolean() });

export const userSettingsSchema = z.object({ version: z.number().int(), autopilot, notifications, feed, hiring });
export type UserSettings = z.infer<typeof userSettingsSchema>;

/** Body of PATCH /api/settings: any subset, nothing unknown. */
export const userPatchSchema = z.strictObject({
  autopilot: autopilot.partial().strict().optional(),
  notifications: z.strictObject({
    digest: notifications.shape.digest.optional(),
    minFit: notifications.shape.minFit.optional(),
    channel: notifications.shape.channel.optional(),
    quietHours: quietHours.partial().strict().optional(),
  }).optional(),
  feed: feed.partial().strict().optional(),
  hiring: hiring.partial().strict().optional(),
});
export type UserSettingsPatch = z.infer<typeof userPatchSchema>;

/** Autopilot is opt-in: nothing runs for a person until they switch it on. */
export const DEFAULT_USER_SETTINGS: UserSettings = {
  version: SETTINGS_VERSION,
  autopilot: { enabled: false, tailorTop: 0, checkLiveness: true, autoTrackSaved: false },
  notifications: { digest: 'daily', minFit: 'Strong', channel: 'in-app', quietHours: { enabled: false, start: '22:00', end: '08:00', timezone: 'UTC' } },
  feed: { hideOlderThanDays: null, exploration: true, learnedRanking: true },
  hiring: { blindFirst: true },
};

type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Returns a new object: `over` laid on `base`, recursing into plain objects only. Neither input is mutated. */
export function deepMerge<T>(base: T, over: unknown): T {
  if (!isPlain(base) || !isPlain(over)) return (over === undefined ? base : over) as T;
  const out: Plain = { ...base };
  for (const [k, v] of Object.entries(over)) if (v !== undefined) out[k] = deepMerge(base[k], v);
  return out as T;
}

export class SettingsError extends Error {}

/** Stored JSON may be older (missing keys), newer or damaged: defaults fill the gaps and a bad blob falls back to defaults entirely. */
export function getUserSettings(db: Db, userId: string): UserSettings {
  const row = db.get<{ json: string }>('SELECT json FROM user_settings WHERE user_id = ?', userId);
  if (!row) return DEFAULT_USER_SETTINGS;
  try {
    const merged = deepMerge(DEFAULT_USER_SETTINGS, JSON.parse(row.json));
    const r = userSettingsSchema.safeParse({ ...merged, version: SETTINGS_VERSION });
    return r.success ? r.data : DEFAULT_USER_SETTINGS;
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

export interface SettingsCtx { emailAvailable: boolean }

/** Validate `patch`, merge it over the current settings, store and return the full new settings. Throws SettingsError for a refusal. */
export function patchUserSettings(db: Db, userId: string, patch: unknown, ctx: SettingsCtx): UserSettings {
  const p = userPatchSchema.safeParse(patch);
  if (!p.success) throw new SettingsError(p.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  const next = userSettingsSchema.parse(deepMerge(getUserSettings(db, userId), p.data));
  if (p.data.notifications?.channel === 'email' && !ctx.emailAvailable) throw new SettingsError('notifications.channel: email is not configured on this server, use "in-app"');
  db.run('INSERT INTO user_settings (user_id, json) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET json = excluded.json', userId, JSON.stringify(next));
  return next;
}

/** Minutes since local midnight in `timeZone` at `nowMs`. */
export function localMinutes(nowMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(nowMs));
  const get = (t: string): number => Number(parts.find((x) => x.type === t)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

const toMin = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** True while the person's quiet hours cover `nowMs`. The window may wrap midnight (22:00 to 08:00); start === end means no window. */
export function inQuietHours(q: UserSettings['notifications']['quietHours'], nowMs: number): boolean {
  if (!q.enabled) return false;
  const [s, e, m] = [toMin(q.start), toMin(q.end), localMinutes(nowMs, q.timezone)];
  if (s === e) return false;
  return s < e ? m >= s && m < e : m >= s || m < e;
}

// ---------------------------------------------------------------- operator (instance)

export const KNOWN_SOURCES: string[] = [...FEEDS.map((f) => f.name), 'boards'];

/** Values the environment gave at boot; instance settings override them, so they are captured before any override is applied. */
const ENV = { demoData: config.demoData, scanEveryHours: config.jobScanEveryHours, liveJobSources: config.liveJobSources };

const instanceShape = {
  enabledSources: z.array(z.string()).max(50).refine((a) => a.every((s) => KNOWN_SOURCES.includes(s)), `unknown source (known: ${KNOWN_SOURCES.join(', ')})`),
  scanEveryHours: z.number().min(0).max(168),
  demoMode: z.enum(['auto', 'on', 'off']),
  registrationOpen: z.boolean(),
};
export const instanceSettingsSchema = z.object(instanceShape);
export type InstanceSettings = z.infer<typeof instanceSettingsSchema>;
export const instancePatchSchema = z.strictObject({
  enabledSources: instanceShape.enabledSources.optional(),
  scanEveryHours: instanceShape.scanEveryHours.optional(),
  demoMode: instanceShape.demoMode.optional(),
  registrationOpen: instanceShape.registrationOpen.optional(),
});

export function defaultInstanceSettings(): InstanceSettings {
  return { enabledSources: [...KNOWN_SOURCES], scanEveryHours: ENV.scanEveryHours, demoMode: ENV.demoData, registrationOpen: true };
}

export function getInstanceSettings(db: Db): InstanceSettings {
  const out: Record<string, unknown> = { ...defaultInstanceSettings() };
  for (const r of db.all<{ key: string; value: string }>('SELECT key, value FROM instance_settings')) {
    try {
      const f = (instanceShape as Record<string, z.ZodType>)[r.key];
      const v = f?.safeParse(JSON.parse(r.value));
      if (v?.success) out[r.key] = v.data;
    } catch { /* a damaged row is ignored: the default stays */ }
  }
  return out as InstanceSettings;
}

/** Make the running process agree with the stored operator settings (call at boot and after every change). */
export function applyInstanceSettings(db: Db): InstanceSettings {
  const s = getInstanceSettings(db);
  config.demoData = s.demoMode; // takes effect immediately
  // The scanner reads scanEveryHours and enabledSources from the database on every tick (ingest/scan.ts); these copies keep
  // `config` truthful for the rest of the process (POST /api/jobs/scan checks liveJobSources).
  config.jobScanEveryHours = s.scanEveryHours;
  config.liveJobSources = ENV.liveJobSources && s.enabledSources.length > 0;
  return s;
}

export function patchInstanceSettings(db: Db, patch: unknown): InstanceSettings {
  const p = instancePatchSchema.safeParse(patch);
  if (!p.success) throw new SettingsError(p.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  db.tx(() => { for (const [k, v] of Object.entries(p.data)) if (v !== undefined) db.run('INSERT INTO instance_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v)); });
  return applyInstanceSettings(db);
}

/** HD_LIVE_JOBS as the environment set it. The scanner starts on this, then obeys the stored operator settings tick by tick. */
export const liveJobsEnv = (): boolean => ENV.liveJobSources;

/** Sign-ups are open unless the operator closed them; the very first account can always be created (it becomes the admin). */
export function registrationOpen(db: Db): boolean {
  if (getInstanceSettings(db).registrationOpen) return true;
  return (db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n ?? 0) === 0;
}

/** Admin = the verified account whose email is HD_ADMIN_EMAIL, or, when that is unset, the first account ever registered. */
export function isAdmin(db: Db, user: Pick<User, 'id' | 'email' | 'verified'>): boolean {
  if (config.adminEmail) return user.email.toLowerCase() === config.adminEmail && user.verified !== false;
  return db.get<{ id: string }>('SELECT id FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1')?.id === user.id;
}
