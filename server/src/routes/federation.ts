import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import { assertVerified, clientIp, rateLimit, requireUser } from '../auth.ts';
import type { AuthEnv } from '../auth.ts';
import type { Db } from '../db.ts';
import { getIdentity } from '../federation.crypto.ts';
import { decideFedIntro, fedIntrosFor, handleInbox, requestFedIntro, retryAnswers } from '../federation.intro.ts';
import {
  FedError, addPeer, buildFeed, federationConsent, federationEnabled, fedDeps, instanceName, listPeers, matchFederatedCards, peerHost, removePeer, setFederationShare, syncAll, syncPeer,
} from '../federation.ts';
import type { PeerRow } from '../federation.ts';
import * as repo from '../repo.ts';
import { isAdmin } from '../settings.ts';
import { HttpError, body } from './util.ts';

type Status = 200 | 400 | 401 | 403 | 404 | 409 | 429;

/** Federation endpoints, mounted at '/'. The feed and the inbox are public (the inbox checks signatures); the rest need an account. See docs/FEDERATION.md. */
export function federationRoutes(db: Db): Hono<AuthEnv> {
  const r = new Hono<AuthEnv>();
  /** A FedError is an expected refusal (bad peer, gone card, unreachable host): answer it with its own status instead of a 500. */
  const fedJson = async (c: Context<AuthEnv>, fn: () => Promise<unknown> | unknown): Promise<Response> => {
    try { return c.json((await fn()) as object); } catch (e) { if (e instanceof FedError) return c.json({ error: e.message }, e.status); throw e; }
  };
  const needOn = (): void => { if (!federationEnabled()) throw new HttpError(404, 'federation is off on this server (HD_FEDERATION=off)'); };
  const adminOnly = (c: Context<AuthEnv>): void => { if (!isAdmin(db, c.get('user'))) throw new HttpError(403, 'only the server admin can do this'); };

  // ---------- public ----------
  r.get('/.well-known/humpty-federation.json', (c) => {
    needOn();
    if (!rateLimit(`fedfeed:${clientIp(c)}`, 300, 60_000)) throw new HttpError(429, 'slow down a little');
    const page = Number(c.req.query('page') ?? 0);
    if (!Number.isInteger(page) || page < 0 || page > 10_000) throw new HttpError(400, 'page must be a whole number from 0');
    c.header('cache-control', 'no-store');
    return c.json(buildFeed(db, page));
  });

  r.post('/api/federation/inbox', async (c) => {
    needOn();
    if (!rateLimit(`fedinbox:${clientIp(c)}`, 600, 60_000)) throw new HttpError(429, 'slow down a little');
    let raw: unknown;
    try { raw = await c.req.json(); } catch { throw new HttpError(400, 'invalid JSON body'); }
    const out = await handleInbox(db, raw);
    return c.json(out.body, out.status as Status);
  });

  // ---------- candidate: the second opt-in ----------
  r.get('/api/federation/consent', requireUser(db, 'candidate'), (c) => c.json({
    ...federationConsent(db, c.get('user').id),
    shared: ['seniority', 'years of experience (whole years)', 'up to 12 skills', 'up to 5 industries', 'coarse location (the last part of what you wrote)', 'remote preference', 'openness'],
    neverShared: ['name', 'email', 'headline and summary', 'current employer', 'pay expectations', 'goals', 'dealbreakers', 'CV text'],
    note: 'You appear on other servers only while BOTH "discoverable" and this are on. Turning either off removes you from this server\'s feed at once; other servers drop their copy at their next pull.',
  }));

  r.post('/api/federation/consent', requireUser(db, 'candidate'), async (c) => {
    const { share } = await body(c, z.object({ share: z.boolean() }));
    const u = c.get('user');
    repo.getOrCreateCandidate(db, u);
    setFederationShare(db, u.id, share);
    return c.json(federationConsent(db, u.id));
  });

  // ---------- intros (candidate sees requests that came in, employer sees the ones they sent) ----------
  r.get('/api/federation/intros', requireUser(db), (c) => c.json({ intros: fedIntrosFor(db, c.get('user')) }));

  r.post('/api/federation/intros/:id/decide', requireUser(db, 'candidate'), async (c) => {
    needOn();
    const { accept } = await body(c, z.object({ accept: z.boolean() }));
    return fedJson(c, async () => { const res = await decideFedIntro(db, c.get('user'), c.req.param('id'), accept); return { ok: true, status: res.intro.status, delivered: res.delivered, intro: res.intro }; });
  });

  // ---------- employer ----------
  r.get('/api/federation/roles/:roleId/candidates', requireUser(db, 'company'), async (c) => {
    needOn();
    const role = repo.getRole(db, c.req.param('roleId'));
    if (!role || role.ownerId !== c.get('user').id) throw new HttpError(404, 'role not found');
    return c.json({ candidates: await matchFederatedCards(db, role), blind: true, ready: role.brief.completeness >= 0.3 });
  });

  r.post('/api/federation/roles/:roleId/candidates/:cardId/intro', requireUser(db, 'company'), async (c) => {
    needOn();
    const u = c.get('user');
    assertVerified(u);
    if (!rateLimit(`fedintro:${u.id}`, 30, 3600_000)) throw new HttpError(429, 'too many introduction requests, try later');
    return fedJson(c, async () => ({ intro: await requestFedIntro(db, u, c.req.param('roleId'), c.req.param('cardId')) }));
  });

  // ---------- admin ----------
  const peerView = (p: PeerRow) => ({
    id: p.id, url: p.base_url, host: peerHost(p), instanceId: p.instance_id, name: p.name, addedAt: p.added_at, lastSyncAt: p.last_sync_at, lastOkAt: p.last_ok_at,
    lastError: p.last_error || null, roles: p.roles_count, cards: p.cards_count,
  });

  r.get('/api/admin/federation', requireUser(db), (c) => {
    adminOnly(c);
    const id = getIdentity(db);
    return c.json({ enabled: federationEnabled(), instance: { id: id.id, publicKey: id.publicKey, name: instanceName() }, peers: listPeers(db).map(peerView) });
  });

  r.post('/api/admin/federation/peers', requireUser(db), async (c) => {
    adminOnly(c);
    needOn();
    const { url } = await body(c, z.object({ url: z.string().min(8).max(300) }));
    return fedJson(c, async () => {
      const peer = await addPeer(db, url, c.get('user').id);
      return { peer: peerView(peer), sync: await syncPeer(db, peer) }; // pull straight away so the admin sees roles arrive
    });
  });

  r.delete('/api/admin/federation/peers/:id', requireUser(db), (c) => {
    adminOnly(c);
    if (!removePeer(db, c.req.param('id'))) throw new HttpError(404, 'peer not found');
    return c.json({ ok: true });
  });

  /** "Sync now": every peer, or one with { peerId }. The scheduled pull does the same (HD_FEDERATION_HOURS). */
  r.post('/api/admin/federation/sync', requireUser(db), async (c) => {
    adminOnly(c);
    needOn();
    if (!rateLimit(`fedsync:${c.get('user').id}`, 20, 3600_000)) throw new HttpError(429, 'too many syncs, try later');
    const { peerId } = await body(c, z.object({ peerId: z.string().max(40).optional() }).default({}));
    const one = peerId ? listPeers(db).find((p) => p.id === peerId) : undefined;
    if (peerId && !one) throw new HttpError(404, 'peer not found');
    const results = one ? [await syncPeer(db, one, fedDeps.net)] : await syncAll(db, fedDeps.net);
    return c.json({ results, answersDelivered: await retryAnswers(db) });
  });

  return r;
}
