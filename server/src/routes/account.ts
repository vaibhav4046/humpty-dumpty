import { Hono } from 'hono';
import { z } from 'zod';
import type { User } from '../../../shared/types.ts';
import { clientIp, consumeToken, createToken, findUserByLogin, hashPassword, pendingKey, requireUser, startSession, userFromRequest } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import { rateLimit } from '../auth.ts';
import { config } from '../config.ts';
import type { Db } from '../db.ts';
import { nowIso } from '../db.ts';
import { exportSignals } from '../learn.ts';
import { mailEnabled } from '../mailer.ts';
import * as repo from '../repo.ts';
import { getUserSettings } from '../settings.ts';
import { HttpError, body } from './util.ts';

const HOUR = 3600_000;

/** Sends a one-time link. Without SMTP the link goes to the server log (the operator is the only reader). */
function mailLink(db: Db, user: Pick<User, 'id' | 'email' | 'name'>, kind: 'reset' | 'verify'): void {
  const raw = createToken(db, user.id, kind, kind === 'reset' ? HOUR : 24 * HOUR);
  const link = `${config.publicUrl}/${kind === 'reset' ? 'reset' : 'verify'}?token=${raw}`;
  const first = user.name.split(/\s+/)[0] || 'there';
  const text = kind === 'reset'
    ? `Hi ${first},\n\nSomeone asked to reset your Humpty & Dumpty password. If it was you, open this link within an hour:\n${link}\n\nIf it was not you, ignore this email. Your password has not changed.`
    : `Hi ${first},\n\nConfirm your email so Humpty & Dumpty can introduce you:\n${link}\n\nThe link works for 24 hours.`;
  repo.sendMail(db, user.id, user.email, kind === 'reset' ? 'Reset your Humpty & Dumpty password' : 'Confirm your email', text, 'system');
  if (!mailEnabled()) process.stdout.write(`[hd] ${kind} link for ${user.email} (no SMTP configured): ${link}\n`);
}

export function sendVerification(db: Db, user: User): void {
  if (mailEnabled() && !user.verified) mailLink(db, user, 'verify');
}

/** Someone tried to sign up with an address that already has an account: tell the owner, and only the owner. */
export function sendAlreadyRegistered(db: Db, user: Pick<User, 'id' | 'email' | 'name'>): void {
  const first = user.name.split(/\s+/)[0] || 'there';
  repo.sendMail(db, user.id, user.email, 'You already have an account with Humpty & Dumpty',
    `Hi ${first},\n\nSomeone (probably you) tried to sign up with this email address, but it already has an account. Nothing was changed.\n\nLog in: ${config.publicUrl}/login\nForgot the password: ${config.publicUrl}/forgot\n\nIf it was not you, you can ignore this email.`, 'system');
}

/** Everything the service holds about one person, in one JSON file. */
export function exportUser(db: Db, user: User): Record<string, unknown> {
  const cand = db.get<{ profile: string; network_opt_in: number }>('SELECT profile, network_opt_in FROM candidates WHERE user_id = ?', user.id);
  const roles = repo.listRoles(db, user.id).map((r) => ({ ...r, pipeline: repo.pipelineFor(db, r.id) }));
  return {
    exportedAt: nowIso(),
    account: { id: user.id, email: user.email, name: user.name, role: user.role },
    profile: cand ? JSON.parse(cand.profile) : null,
    discoverableByEmployers: cand ? !!cand.network_opt_in : null,
    tracker: db.all('SELECT job_id, status, note, updated_at FROM tracker WHERE user_id = ?', user.id),
    votes: db.all('SELECT job_id, vote FROM job_votes WHERE user_id = ?', user.id),
    intros: cand ? repo.introsForCandidate(db, user.id) : [],
    messages: db.all('SELECT agent, scope, role, text, ts FROM messages WHERE user_id = ? ORDER BY ts', user.id),
    emails: db.all('SELECT to_addr, subject, body, kind, status, created_at FROM outbox WHERE user_id = ? ORDER BY created_at', user.id),
    roles,
    webhooks: db.all('SELECT url, created_at FROM webhooks WHERE owner_id = ?', user.id),
    settings: getUserSettings(db, user.id),
    signals: exportSignals(db, user.id),
  };
}

/** Hard delete. Roles the person owns go with their pipelines; candidate rows go with their intros everywhere. */
export function eraseUser(db: Db, userId: string): void {
  db.tx(() => {
    for (const r of db.all<{ id: string }>('SELECT id FROM roles WHERE owner_id = ?', userId)) {
      for (const t of ['brief_versions', 'pipeline', 'pipeline_events', 'feedback', 'intros', 'cand_seen']) db.run(`DELETE FROM ${t} WHERE role_id = ?`, r.id);
      db.run('DELETE FROM jobs WHERE id = ?', repo.roleJobId(r.id));
      db.run('DELETE FROM kv WHERE k LIKE ?', `%${r.id}%`);
      db.run('DELETE FROM roles WHERE id = ?', r.id);
    }
    for (const t of ['pipeline', 'pipeline_events', 'feedback', 'intros', 'cand_seen']) db.run(`DELETE FROM ${t} WHERE candidate_id = ?`, userId);
    for (const t of ['candidates', 'tracker', 'job_votes', 'job_seen', 'messages', 'outbox', 'sessions', 'auth_tokens']) db.run(`DELETE FROM ${t} WHERE user_id = ?`, userId);
    for (const t of ['signals', 'user_settings']) db.run(`DELETE FROM ${t} WHERE user_id = ?`, userId);
    db.run('DELETE FROM webhook_deliveries WHERE owner_id = ?', userId);
    db.run('DELETE FROM webhooks WHERE owner_id = ?', userId);
    db.run('DELETE FROM kv WHERE k LIKE ?', `%${userId}%`);
    db.run('DELETE FROM users WHERE id = ?', userId);
  });
}

export function accountRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();

  r.post('/auth/forgot', async (c) => {
    const b = await body(c, z.object({ email: z.string().max(200) }));
    const email = b.email.toLowerCase().trim();
    if (!rateLimit(`forgot:ip:${clientIp(c)}`, 20, HOUR) || !rateLimit(`forgot:${email}`, 3, HOUR)) throw new HttpError(429, 'too many requests, try again later');
    const u = db.get<{ id: string; email: string; name: string }>('SELECT id, email, name FROM users WHERE email = ?', email);
    if (u) mailLink(db, u, 'reset');
    // Same answer either way: this endpoint must not reveal which emails have accounts.
    return c.json({ ok: true, message: 'If that email has an account, a reset link is on its way.' });
  });

  r.post('/auth/reset', async (c) => {
    const b = await body(c, z.object({ token: z.string().min(20).max(200), password: z.string().min(8).max(200) }));
    if (!rateLimit(`reset:ip:${clientIp(c)}`, 20, HOUR)) throw new HttpError(429, 'too many attempts, try again later');
    const userId = consumeToken(db, b.token, 'reset');
    if (!userId) throw new HttpError(400, 'this reset link is invalid or has expired');
    const { hash, salt } = hashPassword(b.password);
    db.tx(() => {
      // Opening the link proves control of the inbox, so the address counts as verified too.
      db.run('UPDATE users SET pw_hash = ?, salt = ?, verified_at = COALESCE(verified_at, ?) WHERE id = ?', hash, salt, nowIso(), userId);
      db.run('DELETE FROM sessions WHERE user_id = ?', userId);
      db.run('DELETE FROM kv WHERE k = ?', pendingKey(userId));
    });
    return c.json({ ok: true });
  });

  r.post('/auth/verify', async (c) => {
    const b = await body(c, z.object({ token: z.string().min(20).max(200) }));
    const userId = consumeToken(db, b.token, 'verify');
    if (!userId) throw new HttpError(400, 'this confirmation link is invalid or has expired');
    db.run('UPDATE users SET verified_at = ? WHERE id = ?', nowIso(), userId);
    db.run('DELETE FROM kv WHERE k = ?', pendingKey(userId));
    return c.json({ ok: true });
  });

  // Signed in (no body): resend to yourself. Signed out ({ email }): the account cannot log in until it is confirmed, so this
  // is the only way to get a new link. The answer never depends on whether the address has an account, is confirmed, or is
  // pending, and nothing is sent when mail is not configured (the link would only go to the server log).
  r.post('/auth/resend-verification', async (c) => {
    const signedIn = userFromRequest(db, c);
    const raw = await c.req.json().catch(() => ({}));
    const parsed = z.object({ email: z.string().max(200).optional() }).safeParse(raw);
    const email = parsed.success ? parsed.data.email?.toLowerCase().trim() : undefined;
    if (signedIn && !email) {
      if (signedIn.verified) return c.json({ ok: true, already: true });
      if (!rateLimit(`resend:${signedIn.id}`, 3, HOUR)) throw new HttpError(429, 'verification was already sent a few times, check your inbox and spam');
      sendVerification(db, signedIn);
      return c.json({ ok: true });
    }
    if (!email) throw new HttpError(400, 'email: required');
    if (!mailEnabled()) throw new HttpError(400, 'this server does not send email, so there is nothing to resend');
    if (!rateLimit(`resend:ip:${clientIp(c)}`, 20, HOUR) || !rateLimit(`resend:${email}`, 3, HOUR)) throw new HttpError(429, 'too many requests, try again later');
    const u = db.get<{ id: string; email: string; name: string; role: string; verified_at: string | null }>('SELECT id, email, name, role, verified_at FROM users WHERE email = ?', email);
    if (u && !u.verified_at) sendVerification(db, { id: u.id, email: u.email, name: u.name, role: u.role as User['role'], verified: false });
    return c.json({ ok: true, message: 'If that address has an account waiting to be confirmed, a new link is on its way.' });
  });

  r.post('/me/password', requireUser(db), async (c) => {
    const u = c.get('user');
    const b = await body(c, z.object({ current: z.string().max(200), next: z.string().min(8).max(200) }));
    if (!rateLimit(`pw:${u.id}`, 10, HOUR)) throw new HttpError(429, 'too many attempts, try again later');
    if (!findUserByLogin(db, u.email, b.current)) throw new HttpError(403, 'your current password is not right');
    const { hash, salt } = hashPassword(b.next);
    db.tx(() => {
      db.run('UPDATE users SET pw_hash = ?, salt = ? WHERE id = ?', hash, salt, u.id);
      db.run('DELETE FROM sessions WHERE user_id = ?', u.id);
    });
    startSession(db, c, u.id); // every other device is signed out; this one stays in
    return c.json({ ok: true });
  });

  r.get('/me/export', requireUser(db), (c) => {
    const u = c.get('user');
    c.header('content-disposition', 'attachment; filename="humpty-dumpty-export.json"');
    return c.json(exportUser(db, u));
  });

  r.delete('/me', requireUser(db), async (c) => {
    const u = c.get('user');
    const b = await body(c, z.object({ password: z.string().max(200) }));
    if (!rateLimit(`erase:${u.id}`, 5, HOUR)) throw new HttpError(429, 'too many attempts, try again later');
    if (!findUserByLogin(db, u.email, b.password)) throw new HttpError(403, 'wrong password');
    eraseUser(db, u.id);
    return c.json({ ok: true });
  });

  return r;
}
