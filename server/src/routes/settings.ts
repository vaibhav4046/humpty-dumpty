import { Hono } from 'hono';
import type { User } from '../../../shared/types.ts';
import { requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import type { Db } from '../db.ts';
import { listBoards } from '../ingest/boards.ts';
import { learningReport, wipeSignals } from '../learn.ts';
import { getLlmStatus } from '../llm.ts';
import { mailEnabled, mailMode } from '../mailer.ts';
import { SettingsError, getInstanceSettings, getUserSettings, isAdmin, patchInstanceSettings, patchUserSettings } from '../settings.ts';
import { HttpError } from './util.ts';

export interface SettingsDeps { emailAvailable: () => boolean }
const BOARD_LIST_MAX = 100;

async function json(c: { req: { json: () => Promise<unknown> } }): Promise<unknown> {
  try { return await c.req.json(); } catch { throw new HttpError(400, 'invalid JSON body'); }
}

/** Per-user settings, the learning view, and the operator (admin) settings. Mounted under /api. */
export function settingsRoutes(db: Db, deps: SettingsDeps = { emailAvailable: mailEnabled }): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  const meta = (u: User) => ({ emailAvailable: deps.emailAvailable(), isAdmin: isAdmin(db, u), role: u.role });
  const adminOnly = (u: User): void => { if (!isAdmin(db, u)) throw new HttpError(403, 'only the server admin can change instance settings'); };

  r.get('/settings', requireUser(db), (c) => {
    const u = c.get('user');
    return c.json({ settings: getUserSettings(db, u.id), meta: meta(u) });
  });

  r.patch('/settings', requireUser(db), async (c) => {
    const u = c.get('user');
    const raw = await json(c);
    try {
      return c.json({ settings: patchUserSettings(db, u.id, raw, { emailAvailable: deps.emailAvailable() }), meta: meta(u) });
    } catch (e) {
      if (e instanceof SettingsError) throw new HttpError(400, e.message);
      throw e;
    }
  });

  r.get('/settings/learning', requireUser(db), (c) => {
    const u = c.get('user');
    const { adjust, ...rep } = learningReport(db, u.id);
    return c.json({ enabled: getUserSettings(db, u.id).feed.learnedRanking, ...rep, weight: adjust.weight });
  });

  r.delete('/settings/learning', requireUser(db), (c) => c.json({ ok: true, deleted: wipeSignals(db, c.get('user').id) }));

  r.get('/admin/settings', requireUser(db), (c) => {
    const u = c.get('user');
    adminOnly(u);
    const boards = listBoards(db);
    const byStatus: Record<string, number> = {};
    for (const b of boards) byStatus[b.status] = (byStatus[b.status] ?? 0) + 1;
    const llm = getLlmStatus();
    return c.json({
      settings: getInstanceSettings(db),
      readOnly: {
        llm: { mode: llm.mode, provider: llm.provider, model: llm.model, available: llm.available, note: llm.note, setBy: 'environment (HD_LLM, HD_LLM_URL, HD_LLM_MODEL)' },
        mail: { configured: mailEnabled(), delivery: mailMode() === 'none' ? 'local-outbox' : mailMode() },
        boards: {
          total: boards.length, byStatus, truncated: boards.length > BOARD_LIST_MAX,
          list: boards.slice(0, BOARD_LIST_MAX).map((b) => ({ id: b.id, provider: b.provider, company: b.company, status: b.status, jobCount: b.job_count, origin: b.origin, lastOkAt: b.last_ok_at })),
        },
      },
      appliesWhen: { demoMode: 'immediately', registrationOpen: 'immediately', scanEveryHours: 'within a minute (the scanner reads it on every tick)', enabledSources: 'on the next scan (each source is checked before it is fetched)' },
    });
  });

  r.patch('/admin/settings', requireUser(db), async (c) => {
    adminOnly(c.get('user'));
    const raw = await json(c);
    try {
      return c.json({ settings: patchInstanceSettings(db, raw) });
    } catch (e) {
      if (e instanceof SettingsError) throw new HttpError(400, e.message);
      throw e;
    }
  });

  return r;
}
