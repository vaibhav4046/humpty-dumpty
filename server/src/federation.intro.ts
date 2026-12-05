import { z } from 'zod';
import type { User } from '../../shared/types.ts';
import { logDecision } from './audit.ts';
import { draftPitch } from './brain/brief.ts';
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { PROTOCOL, cardIdFor, getIdentity, newNonce, signDoc, verifyDoc } from './federation.crypto.ts';
import type { FedNet } from './federation.net.ts';
import { FedError, eligibleCandidates, fedDeps, federationEnabled, listPeers, peerByInstance, peerById, peerHost, syncAll } from './federation.ts';
import type { PeerRow } from './federation.ts';
import * as repo from './repo.ts';
import { fireWebhooks } from './services.ts';
import { VERIFY_FIRST, verifiedCompany } from './pipeline.ts';
import { uid } from './text.ts';

// Cross-instance introductions. The employer's instance asks, the candidate's HOME instance shows the candidate a request, and contact
// details travel only in the signed answer to a yes. Protocol and threat model: docs/FEDERATION.md.

export const MSG_SKEW_MS = 5 * 60_000;
const NONCE_KEEP_MS = 15 * 60_000;
const MAX_PENDING_PER_CANDIDATE = 25;

const s = (n: number): z.ZodString => z.string().max(n);
const envelopeSchema = z.object({
  protocol: z.literal(PROTOCOL), type: z.enum(['intro.request', 'intro.answer']), from: s(64), to: s(64),
  nonce: z.string().regex(/^[a-f0-9]{32}$/), ts: z.number().int(), body: z.record(z.string(), z.unknown()), signature: s(200),
});
const requestBody = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), cardId: z.string().regex(/^[a-f0-9]{24}$/),
  role: z.object({ ref: s(120).min(1), title: s(160), company: s(120) }), pitch: s(1000),
});
const answerBody = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), decision: z.enum(['accept', 'decline']),
  contact: z.object({ name: s(100).min(1), email: s(200).regex(/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/) }).optional(),
});

interface IntroRow {
  id: string; direction: 'in' | 'out'; peer_id: string; request_id: string; owner_id: string | null; candidate_id: string | null; role_ref: string; role_title: string; role_company: string;
  card_ref: string; pitch: string; status: 'pending' | 'requested' | 'accepted' | 'declined' | 'failed'; contact: string | null; error: string; answer_sent: number; created_at: string; decided_at: string | null;
}

type Reply = { status: number; body: Record<string, unknown> };
const reply = (status: number, error: string): Reply => ({ status, body: { error } });
const ok = (extra: Record<string, unknown> = {}): Reply => ({ status: 200, body: { ok: true, ...extra } });
const strip = (t: string): string => t.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- sending

async function send(db: Db, peer: PeerRow, type: 'intro.request' | 'intro.answer', body: Record<string, unknown>, net: FedNet): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = getIdentity(db);
  const env = signDoc(me, { protocol: PROTOCOL, type, from: me.id, to: peer.instance_id, nonce: newNonce(), ts: fedDeps.now(), body });
  try {
    const res = await net.post(`${peer.base_url}/api/federation/inbox`, env);
    if (res.status === 200) return { ok: true };
    let msg = '';
    try { msg = String((JSON.parse(res.body) as { error?: unknown }).error ?? ''); } catch { /* not JSON */ }
    return { ok: false, error: `${peerHost(peer)} answered ${res.status}${msg ? `: ${msg}` : ''}` };
  } catch (e) {
    return { ok: false, error: `could not reach ${peerHost(peer)}: ${e instanceof Error ? e.message : 'failed'}` };
  }
}

/** An employer asks for an introduction to an imported card. Nothing about the person is known here beyond the card. */
export async function requestFedIntro(db: Db, owner: User, roleId: string, cardLocalId: string, net: FedNet = fedDeps.net): Promise<IntroView> {
  const role = repo.getRole(db, roleId);
  if (!role || role.ownerId !== owner.id) throw new FedError(404, 'role not found');
  // the person on the other instance is real: same rule as a local introduction (inbound requests carry the peer's identity instead)
  if (!verifiedCompany(db, role)) throw new FedError(403, VERIFY_FIRST);
  const card = db.get<{ remote_id: string; peer_id: string }>('SELECT remote_id, peer_id FROM fed_cards WHERE id = ?', cardLocalId);
  const peer = card ? peerById(db, card.peer_id) : undefined;
  if (!card || !peer) throw new FedError(404, 'that candidate card is not available (it may have been withdrawn)');
  let row = db.get<IntroRow>("SELECT * FROM fed_intros WHERE direction = 'out' AND peer_id = ? AND role_ref = ? AND card_ref = ?", peer.id, role.id, card.remote_id);
  if (row && !['pending', 'failed'].includes(row.status)) return introView(db, row);
  const pitch = role.brief.pitch || draftPitch(role.brief, role.company);
  if (!row) {
    const id = uid('fi_');
    db.run("INSERT INTO fed_intros (id, direction, peer_id, request_id, owner_id, role_ref, role_title, role_company, card_ref, pitch, status, created_at) VALUES (?, 'out', ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
      id, peer.id, id, owner.id, role.id, role.title.slice(0, 160), role.company.slice(0, 120), card.remote_id, pitch.slice(0, 1000), nowIso());
    row = db.get<IntroRow>('SELECT * FROM fed_intros WHERE id = ?', id)!;
  }
  const res = await send(db, peer, 'intro.request', { requestId: row.request_id, cardId: card.remote_id, role: { ref: role.id, title: row.role_title, company: row.role_company }, pitch: row.pitch }, net);
  db.run('UPDATE fed_intros SET status = ?, error = ? WHERE id = ?', res.ok ? 'requested' : 'failed', res.ok ? '' : res.error, row.id);
  if (res.ok) {
    logDecision(db, { kind: 'federated.intro.requested', subject: `card:${card.remote_id}`, actor: owner.id, ref: role.id, automated: false, inputs: { by: 'employer', home: peerHost(peer), consentNeeded: 'candidate' }, outcome: { status: 'requested' } });
  } else {
    throw new FedError(502, res.error);
  }
  return introView(db, db.get<IntroRow>('SELECT * FROM fed_intros WHERE id = ?', row.id)!);
}

/** The candidate answers. The answer is stored first, then delivered; an undelivered answer is retried (see retryAnswers). */
export async function decideFedIntro(db: Db, user: User, introId: string, accept: boolean, net: FedNet = fedDeps.net): Promise<{ intro: IntroView; delivered: boolean }> {
  const row = db.get<IntroRow>("SELECT * FROM fed_intros WHERE id = ? AND direction = 'in' AND candidate_id = ?", introId, user.id);
  if (!row) throw new FedError(404, 'intro not found');
  if (row.status !== 'requested') throw new FedError(409, 'you already answered this introduction');
  db.run('UPDATE fed_intros SET status = ?, decided_at = ?, answer_sent = 0 WHERE id = ?', accept ? 'accepted' : 'declined', nowIso(), row.id);
  logDecision(db, { kind: 'federated.intro.answered', subject: user.id, actor: user.id, ref: row.id, automated: false, inputs: { by: 'candidate' }, outcome: { status: accept ? 'accepted' : 'declined' } });
  const delivered = await deliverAnswer(db, db.get<IntroRow>('SELECT * FROM fed_intros WHERE id = ?', row.id)!, user, net);
  return { intro: introView(db, db.get<IntroRow>('SELECT * FROM fed_intros WHERE id = ?', row.id)!), delivered };
}

async function deliverAnswer(db: Db, row: IntroRow, user: Pick<User, 'name' | 'email'>, net: FedNet): Promise<boolean> {
  const peer = peerById(db, row.peer_id);
  if (!peer) { db.run('UPDATE fed_intros SET error = ? WHERE id = ?', 'the peer was removed, so the answer could not be delivered', row.id); return false; }
  const yes = row.status === 'accepted';
  const res = await send(db, peer, 'intro.answer', { requestId: row.request_id, decision: yes ? 'accept' : 'decline', ...(yes ? { contact: { name: user.name, email: user.email } } : {}) }, net);
  db.run('UPDATE fed_intros SET answer_sent = ?, error = ? WHERE id = ?', res.ok ? 1 : 0, res.ok ? '' : res.error, row.id);
  return res.ok;
}

/** Answers whose delivery failed are sent again (each try is a fresh message with a fresh nonce; the receiver ignores a second delivery). */
export async function retryAnswers(db: Db, net: FedNet = fedDeps.net): Promise<number> {
  let n = 0;
  for (const row of db.all<IntroRow>("SELECT * FROM fed_intros WHERE direction = 'in' AND status IN ('accepted', 'declined') AND answer_sent = 0")) {
    const u = row.candidate_id ? db.get<{ name: string; email: string }>('SELECT name, email FROM users WHERE id = ?', row.candidate_id) : undefined;
    if (u && (await deliverAnswer(db, row, u, net))) n++;
  }
  return n;
}

// ---------------------------------------------------------------- receiving

/** POST /api/federation/inbox. Order matters: shape, addressee, known peer, signature, freshness, replay, and only then the content. */
export async function handleInbox(db: Db, raw: unknown, now = fedDeps.now()): Promise<Reply> {
  if (!federationEnabled()) return reply(404, 'federation is off on this server');
  const parsed = envelopeSchema.safeParse(raw);
  if (!parsed.success) return reply(400, 'not a federation message');
  const e = parsed.data;
  const me = getIdentity(db);
  if (e.to !== me.id) return reply(400, 'this message is for a different instance');
  const peer = peerByInstance(db, e.from);
  if (!peer) return reply(403, 'unknown peer: its admin has to be added here first');
  if (!verifyDoc(peer.public_key, raw)) return reply(401, 'bad signature');
  if (Math.abs(now - e.ts) > MSG_SKEW_MS) return reply(400, 'stale message (check both clocks)');
  db.run('DELETE FROM fed_nonces WHERE ts < ?', now - NONCE_KEEP_MS);
  try { db.run('INSERT INTO fed_nonces (from_id, nonce, ts) VALUES (?, ?, ?)', e.from, e.nonce, e.ts); } catch { return reply(409, 'replay: this message was already received'); }
  return e.type === 'intro.request' ? receiveRequest(db, peer, e.body) : receiveAnswer(db, peer, e.body);
}

function receiveRequest(db: Db, peer: PeerRow, rawBody: unknown): Reply {
  const b = requestBody.safeParse(rawBody);
  if (!b.success) return reply(400, 'bad intro request');
  const me = getIdentity(db);
  // checked live, not from the last feed: withdrawing either consent stops requests at once
  const cand = eligibleCandidates(db).find((c) => cardIdFor(me, c.id) === b.data.cardId);
  if (!cand) return reply(404, 'gone: that candidate is not available');
  const dup = db.get<{ id: string }>("SELECT id FROM fed_intros WHERE direction = 'in' AND peer_id = ? AND (request_id = ? OR (role_ref = ? AND card_ref = ?))", peer.id, b.data.requestId, b.data.role.ref, b.data.cardId);
  if (dup) return ok({ duplicate: true });
  const pending = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM fed_intros WHERE direction = 'in' AND candidate_id = ? AND status = 'requested'", cand.userId)?.n ?? 0;
  if (pending >= MAX_PENDING_PER_CANDIDATE) return reply(429, 'this candidate has too many pending requests');
  const id = uid('fi_');
  const title = strip(b.data.role.title);
  const company = strip(b.data.role.company);
  db.run("INSERT INTO fed_intros (id, direction, peer_id, request_id, candidate_id, role_ref, role_title, role_company, card_ref, pitch, status, answer_sent, created_at) VALUES (?, 'in', ?, ?, ?, ?, ?, ?, ?, ?, 'requested', 1, ?)",
    id, peer.id, b.data.requestId, cand.userId, b.data.role.ref, title, company, b.data.cardId, strip(b.data.pitch), nowIso());
  const u = db.get<{ email: string }>('SELECT email FROM users WHERE id = ?', cand.userId);
  if (u) {
    repo.sendMail(db, cand.userId, u.email, `An introduction request from another server: ${title} at ${company}`,
      `Humpty here. ${company} (through ${peerHost(peer)}, a server we cannot vouch for) would like to meet you for a ${title} role.\n\nWhat they said:\n${strip(b.data.pitch)}\n\nOpen Humpty's intros to say yes or no. Your name and email go to them only if you say yes.`, 'pitch');
  }
  logDecision(db, { kind: 'federated.intro.received', subject: cand.userId, actor: `peer:${peer.id}`, ref: id, automated: false, inputs: { fromHost: peerHost(peer), via: 'federated card', basis: 'candidate opted in to discoverable and share-across-instances' }, outcome: { status: 'requested' } });
  return ok({ status: 'requested' });
}

function receiveAnswer(db: Db, peer: PeerRow, rawBody: unknown): Reply {
  const b = answerBody.safeParse(rawBody);
  if (!b.success) return reply(400, 'bad intro answer');
  const row = db.get<IntroRow>("SELECT * FROM fed_intros WHERE direction = 'out' AND peer_id = ? AND request_id = ?", peer.id, b.data.requestId);
  if (!row) return reply(404, 'unknown request');
  if (row.status === 'accepted' || row.status === 'declined') return ok({ duplicate: true });
  if (row.status !== 'requested') return reply(409, 'that request is not waiting for an answer');
  const yes = b.data.decision === 'accept';
  if (yes && !b.data.contact) return reply(400, 'an accept needs the contact details');
  const contact = yes && b.data.contact ? { name: strip(b.data.contact.name), email: b.data.contact.email.trim() } : null;
  db.run('UPDATE fed_intros SET status = ?, contact = ?, decided_at = ?, error = ? WHERE id = ?', yes ? 'accepted' : 'declined', contact ? JSON.stringify(contact) : null, nowIso(), '', row.id);
  logDecision(db, { kind: 'federated.intro.answered', subject: `card:${row.card_ref}`, actor: `peer:${peer.id}`, ref: row.role_ref, automated: false, inputs: { by: 'candidate', home: peerHost(peer) }, outcome: { status: yes ? 'accepted' : 'declined' } });
  const owner = row.owner_id ? db.get<{ id: string; email: string }>('SELECT id, email FROM users WHERE id = ?', row.owner_id) : undefined;
  if (owner) {
    if (contact) {
      repo.sendMail(db, owner.id, owner.email, `Introduction: ${contact.name} <> ${row.role_company}`,
        `Dumpty here. ${contact.name} said yes to ${row.role_title} (through ${peerHost(peer)}).\n\nContact: ${contact.email}\n\nFrom here it is yours: book a call and run whatever process works for you.`, 'intro');
      void fireWebhooks(db, owner.id, 'intro.accepted', { roleId: row.role_ref, federated: true });
    } else {
      repo.sendMail(db, owner.id, owner.email, `A candidate passed on ${row.role_title}`, 'Dumpty here. The candidate is not interested right now. No contact details were shared.', 'decline');
      void fireWebhooks(db, owner.id, 'intro.declined', { roleId: row.role_ref, federated: true });
    }
  }
  return ok({ status: yes ? 'accepted' : 'declined' });
}

// ---------------------------------------------------------------- views

export interface IntroView {
  id: string; direction: 'in' | 'out'; status: IntroRow['status']; peer: { id: string; name: string; host: string } | null;
  role: { title: string; company: string; ref: string }; pitch: string; createdAt: string; decidedAt: string | null;
  /** employer side, only after the candidate said yes */
  contact: { name: string; email: string } | null;
  /** candidate side */
  willShare?: string[]; willNotShare?: string[]; answerDelivered?: boolean; error?: string;
}

const WILL_SHARE = ['your name', 'your email'];
const WILL_NOT_SHARE = ['salary expectations', 'dealbreakers', 'goals', 'other roles you track or apply to', 'CV text'];

function introView(db: Db, r: IntroRow): IntroView {
  const p = peerById(db, r.peer_id);
  const base: IntroView = {
    id: r.id, direction: r.direction, status: r.status, peer: p ? { id: p.id, name: p.name, host: peerHost(p) } : null, role: { title: r.role_title, company: r.role_company, ref: r.role_ref },
    pitch: r.pitch, createdAt: r.created_at, decidedAt: r.decided_at, contact: r.direction === 'out' && r.status === 'accepted' && r.contact ? JSON.parse(r.contact) : null,
  };
  if (r.direction === 'in') return { ...base, willShare: WILL_SHARE, willNotShare: WILL_NOT_SHARE, answerDelivered: r.status === 'requested' ? undefined : !!r.answer_sent, ...(r.error ? { error: r.error } : {}) };
  return { ...base, ...(r.error ? { error: r.error } : {}) };
}

/** Candidate: requests that came in. Employer: requests they sent. */
export function fedIntrosFor(db: Db, user: Pick<User, 'id' | 'role'>): IntroView[] {
  const rows = user.role === 'candidate'
    ? db.all<IntroRow>("SELECT * FROM fed_intros WHERE direction = 'in' AND candidate_id = ? ORDER BY created_at DESC", user.id)
    : db.all<IntroRow>("SELECT * FROM fed_intros WHERE direction = 'out' AND owner_id = ? ORDER BY created_at DESC", user.id);
  return rows.map((r) => introView(db, r));
}

/** Timers for index.ts: pull from every peer every HD_FEDERATION_HOURS (default 6, 0 = never), then retry answers that could not be delivered. */
export function startFederation(db: Db, log: (m: string) => void): NodeJS.Timeout[] {
  const hours = Number(process.env.HD_FEDERATION_HOURS ?? '6');
  if (!federationEnabled()) { log('federation: off (HD_FEDERATION=off)'); return []; }
  const me = getIdentity(db); // the key pair is created on first boot
  log(`federation: instance ${me.id}, ${listPeers(db).length} peer(s)${hours > 0 ? `, pulling every ${hours} h` : ', automatic pulls off (HD_FEDERATION_HOURS=0)'}`);
  if (!(hours > 0)) return [];
  const tick = (): void => void syncAll(db).then(() => retryAnswers(db)).catch((err) => log(`federation: sync failed: ${String(err)}`));
  const first = setTimeout(tick, 30_000);
  first.unref();
  return [first, setInterval(tick, hours * 3600_000)];
}
