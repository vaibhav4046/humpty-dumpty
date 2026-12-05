import { z } from 'zod';
import type { CandidateProfile, HiringBrief, Job } from '../../shared/types.ts';
import { emptyProfile } from './brain/profile.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { embed, embedCached } from './embed.ts';
import { PROTOCOL, cardIdFor, getIdentity, instanceIdOf, signDoc, verifyDoc } from './federation.crypto.ts';
import { makeNet, peerOrigin } from './federation.net.ts';
import type { FedNet, NetOpts } from './federation.net.ts';
import { MATCH_BASIS, logDecision } from './audit.ts';
import { isEmployerSource } from './ingest/sources.ts';
import { matchCandidates } from './matching.ts';
import * as repo from './repo.ts';
import { uid } from './text.ts';

// Federation: signed public feeds between self-hosted instances. Protocol and threat model: docs/FEDERATION.md.
// Roles are public already (claimed boards and listed roles). Candidate cards need TWO opt-ins: discoverable AND share-across-instances.

export const FEED_PAGE = 50;
export const MAX_PAGES = 20;
/** how far the feed's own timestamp may differ from our clock (a replayed old page must not resurrect closed roles or withdrawn consent) */
export const FEED_SKEW_MS = 10 * 60_000;
const LEVELS = ['junior', 'mid', 'senior', 'staff', 'lead'] as const;
const MODES = ['remote', 'hybrid', 'onsite', 'any'] as const;

/** Swappable in tests: one shared network and clock for every instance in the process. */
export const fedDeps: { net: FedNet; netOpts: NetOpts; now: () => number } = { net: makeNet(), netOpts: {}, now: () => Date.now() };
export const federationEnabled = (): boolean => process.env.HD_FEDERATION !== 'off';

export class FedError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 502;
  constructor(status: FedError['status'], message: string) { super(message); this.status = status; }
}

// ---------------------------------------------------------------- what we publish

export interface FeedRole {
  id: string; title: string; company: string; location: string; remote: string; seniority: string; skills: string[];
  salaryMin: number | null; salaryMax: number | null; currency: string; postedAt: string; sourceUrl: string; excerpt: string; claimed: boolean;
}
/** An anonymised candidate card. Built only from this whitelist: there is no name, email, headline, summary, employer, pay, goals or dealbreaker. */
export interface FeedCard { id: string; seniority: string; yearsExperience: number; skills: string[]; industries: string[]; location: string; remotePref: string; openness: string }

/** "Leeds, United Kingdom" becomes "United Kingdom". A single word is kept as written (it may be a city: that is the limit of "coarse"). */
export const coarseLocation = (loc: string): string => (loc.split(',').map((s) => s.trim()).filter(Boolean).pop() ?? '').slice(0, 60);

/** Open roles from claimed boards and roles an employer listed directly. Never aggregator rows, demo rows or roles imported from a peer. */
export function publishedRoles(db: Db): FeedRole[] {
  const rows = db.all<Parameters<typeof repo.rowToJob>[0]>("SELECT * FROM jobs WHERE status = 'open' AND dup_of IS NULL AND (source = 'company' OR claimed_by IS NOT NULL) ORDER BY created_at, id");
  // ponytail: whole set in memory; only claimed or directly listed roles, so small. Page in SQL if one instance ever publishes tens of thousands.
  return rows.map(repo.rowToJob).filter((j) => isEmployerSource(j.source)).map((j) => {
    const p = repo.toPublicJob(j);
    return {
      id: p.id, title: p.title, company: p.company, location: p.location, remote: p.remote, seniority: p.seniority, skills: p.skills.slice(0, 20),
      salaryMin: p.salaryMin, salaryMax: p.salaryMax, currency: p.currency, postedAt: p.postedAt, sourceUrl: p.sourceUrl, excerpt: p.excerpt, claimed: p.claimed,
    };
  });
}

export interface EligibleCandidate { id: string; userId: string; profile: CandidateProfile }

/** Only people who are discoverable AND chose to share across instances AND are not "not looking". Demo candidates and rows without an account never. */
export function eligibleCandidates(db: Db): EligibleCandidate[] {
  return db.all<{ id: string; user_id: string; profile: string }>("SELECT id, user_id, profile FROM candidates WHERE network_opt_in = 1 AND federation_share = 1 AND source <> 'seed' AND user_id IS NOT NULL ORDER BY id")
    .map((r) => ({ id: r.id, userId: r.user_id, profile: JSON.parse(r.profile) as CandidateProfile }))
    .filter((c) => c.profile.openness !== 'not_looking' && c.profile.skills.length > 0);
}

export function publishedCards(db: Db): FeedCard[] {
  const id = getIdentity(db);
  return eligibleCandidates(db).map(({ id: cid, profile: p }) => ({
    id: cardIdFor(id, cid), seniority: p.seniority, yearsExperience: Math.max(0, Math.min(60, Math.round(p.yearsExperience))), skills: p.skills.slice(0, 12).map((s) => s.slice(0, 40)),
    industries: p.industries.slice(0, 5).map((s) => s.slice(0, 40)), location: coarseLocation(p.location), remotePref: p.remotePref, openness: p.openness,
  }));
}

export const instanceName = (): string => (process.env.HD_INSTANCE_NAME ?? '').trim().slice(0, 80) || new URL(config.publicUrl).host;

/** One signed page. Roles and cards are paged separately; `pages` is the larger of the two counts. */
export function buildFeed(db: Db, page: number, now = fedDeps.now()): Record<string, unknown> {
  const id = getIdentity(db);
  const roles = publishedRoles(db);
  const cards = publishedCards(db);
  const pages = Math.max(1, Math.ceil(Math.max(roles.length, cards.length) / FEED_PAGE));
  const from = page * FEED_PAGE;
  return signDoc(id, {
    protocol: PROTOCOL,
    instance: { id: id.id, publicKey: id.publicKey, name: instanceName(), baseUrl: config.publicUrl },
    generatedAt: new Date(now).toISOString(), page, pages,
    roles: roles.slice(from, from + FEED_PAGE), cards: cards.slice(from, from + FEED_PAGE),
  });
}

// ---------------------------------------------------------------- what we accept

const s = (n: number): z.ZodString => z.string().max(n);
const money = z.number().nonnegative().nullable();
const roleSchema = z.object({
  id: s(120).min(1), title: s(160), company: s(120), location: s(120), remote: z.enum(MODES), seniority: z.enum(LEVELS), skills: z.array(s(40)).max(20),
  salaryMin: money, salaryMax: money, currency: s(3), postedAt: s(40), sourceUrl: s(500), excerpt: s(600), claimed: z.boolean(),
});
const cardSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/), seniority: z.enum(LEVELS), yearsExperience: z.number().int().min(0).max(60), skills: z.array(s(40)).max(12),
  industries: z.array(s(40)).max(5), location: s(60), remotePref: z.enum(MODES), openness: z.enum(['active', 'passive']),
});
const feedSchema = z.object({
  protocol: z.literal(PROTOCOL),
  instance: z.object({ id: s(64), publicKey: s(200), name: s(80), baseUrl: s(200) }),
  generatedAt: s(40), page: z.number().int().min(0), pages: z.number().int().min(1).max(10_000),
  roles: z.array(roleSchema).max(FEED_PAGE), cards: z.array(cardSchema).max(FEED_PAGE),
});
export type FeedDoc = z.infer<typeof feedSchema> & { signature: string };

export interface PeerRow {
  id: string; base_url: string; instance_id: string; public_key: string; name: string; added_by: string | null; added_at: string;
  last_sync_at: string | null; last_ok_at: string | null; last_error: string; roles_count: number; cards_count: number;
}

export const listPeers = (db: Db): PeerRow[] => db.all<PeerRow>('SELECT * FROM fed_peers ORDER BY added_at');
export const peerById = (db: Db, id: string): PeerRow | undefined => db.get<PeerRow>('SELECT * FROM fed_peers WHERE id = ?', id);
export const peerByInstance = (db: Db, instanceId: string): PeerRow | undefined => db.get<PeerRow>('SELECT * FROM fed_peers WHERE instance_id = ?', instanceId);
export const peerHost = (p: Pick<PeerRow, 'base_url'>): string => new URL(p.base_url).host;
const peerSource = (instanceId: string): string => `fed:${instanceId.slice(4, 16)}`;

/** Fetch one page, check the signature (against the pinned key when we have one), the instance id and the freshness. */
async function fetchPage(net: FedNet, base: string, page: number, pinned: { key: string; instanceId: string } | null, now: number): Promise<FeedDoc> {
  let res;
  try { res = await net.get(`${base}/.well-known/humpty-federation.json?page=${page}`); } catch (e) { throw new FedError(502, `could not reach ${base}: ${e instanceof Error ? e.message : 'failed'}`); }
  if (res.status !== 200) throw new FedError(502, `${base} answered ${res.status}`);
  let raw: unknown;
  try { raw = JSON.parse(res.body); } catch { throw new FedError(502, 'the feed is not JSON'); }
  const inst = (raw as { instance?: { id?: unknown; publicKey?: unknown } } | null)?.instance;
  const key = typeof inst?.publicKey === 'string' ? inst.publicKey : '';
  if (!key || instanceIdOf(key) !== inst?.id) throw new FedError(400, 'the feed names an instance id that does not match its public key');
  if (pinned && (key !== pinned.key || inst?.id !== pinned.instanceId)) throw new FedError(400, 'the feed is signed with a different key than the one pinned for this peer');
  if (!verifyDoc(key, raw)) throw new FedError(400, 'the feed signature is not valid');
  const doc = feedSchema.safeParse(raw);
  if (!doc.success) throw new FedError(400, `the feed has the wrong shape: ${doc.error.issues[0]?.path.join('.')} ${doc.error.issues[0]?.message}`);
  if (doc.data.page !== page) throw new FedError(400, 'the feed answered a different page than the one asked for');
  if (Math.abs(now - Date.parse(doc.data.generatedAt)) > FEED_SKEW_MS) throw new FedError(400, 'the feed is stale or from the future (check both clocks)');
  return { ...doc.data, signature: (raw as { signature: string }).signature };
}

/** Admin adds a peer by address. It must serve a valid signed feed; its key is pinned from then on (trust on first use). */
export async function addPeer(db: Db, url: string, addedBy: string, net: FedNet = fedDeps.net): Promise<PeerRow> {
  let base: string;
  try { base = await peerOrigin(url, fedDeps.netOpts); } catch (e) { throw new FedError(400, e instanceof Error ? e.message : 'bad address'); }
  const doc = await fetchPage(net, base, 0, null, fedDeps.now());
  if (doc.instance.id === getIdentity(db).id) throw new FedError(400, 'that is this instance');
  if (db.get('SELECT 1 FROM fed_peers WHERE base_url = ? OR instance_id = ?', base, doc.instance.id)) throw new FedError(409, 'that peer is already added');
  const id = uid('peer_');
  db.run('INSERT INTO fed_peers (id, base_url, instance_id, public_key, name, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, base, doc.instance.id, doc.instance.publicKey, doc.instance.name, addedBy, nowIso());
  return peerById(db, id)!;
}

/** Stops syncing and delivering to the peer, removes its cards and closes the roles it supplied (tracked roles stay readable). */
export function removePeer(db: Db, id: string): boolean {
  const p = peerById(db, id);
  if (!p) return false;
  db.tx(() => {
    repo.closeSource(db, peerSource(p.instance_id));
    db.run('DELETE FROM fed_cards WHERE peer_id = ?', id);
    db.run('DELETE FROM fed_peers WHERE id = ?', id);
  });
  return true;
}

const safeUrl = (u: string): string => { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : ''; } catch { return ''; } };

/** A remote role as a local Job: marked remote-origin by its source (`fed:<instance>`), linked back, never editable here (no role row exists for it). */
export function roleToJob(peer: PeerRow, r: FeedRole, now = nowIso()): Job {
  const safe = r.id.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 100);
  const home = `${peer.base_url}/jobs/${encodeURIComponent(r.id)}`;
  const posted = Number.isFinite(Date.parse(r.postedAt)) ? r.postedAt : now;
  return {
    id: `fed_${peer.instance_id.slice(4, 16)}_${safe}`, company: r.company, title: r.title, description: r.excerpt || r.title, skills: r.skills,
    seniority: r.seniority as Job['seniority'], location: r.location, remote: r.remote as Job['remote'], salaryMin: r.salaryMin, salaryMax: r.salaryMax,
    currency: r.currency || 'GBP', source: peerSource(peer.instance_id), url: safeUrl(r.sourceUrl) || home, postedAt: posted, extId: r.id,
    sourceLabel: `Shared by ${peerHost(peer)}`, sourceUrl: safeUrl(r.sourceUrl) || home,
  };
}

export interface SyncResult { peerId: string; ok: boolean; roles?: number; cards?: number; truncated?: boolean; error?: string }

/** Pull every page, verify each, then replace what this peer supplied in one transaction. A failed pull changes nothing but the error note. */
export async function syncPeer(db: Db, peer: PeerRow, net: FedNet = fedDeps.net): Promise<SyncResult> {
  const now = fedDeps.now();
  try {
    const pinned = { key: peer.public_key, instanceId: peer.instance_id };
    const first = await fetchPage(net, peer.base_url, 0, pinned, now);
    const pages = Math.min(first.pages, MAX_PAGES);
    const roles = [...first.roles];
    const cards = [...first.cards];
    for (let p = 1; p < pages; p++) {
      const doc = await fetchPage(net, peer.base_url, p, pinned, now);
      roles.push(...doc.roles);
      cards.push(...doc.cards);
    }
    const truncated = first.pages > MAX_PAGES;
    db.tx(() => {
      const source = peerSource(peer.instance_id);
      const stamp = nowIso();
      const seen = new Set<string>();
      for (const r of roles) {
        const job = roleToJob(peer, r, stamp);
        if (seen.has(job.id)) continue;
        seen.add(job.id);
        repo.upsertJob(db, job, stamp);
      }
      if (!truncated) { if (seen.size) repo.closeMissing(db, source, [...seen], 1, stamp); else repo.closeSource(db, source, stamp); }
      const have = new Set<string>();
      for (const c of cards) {
        if (have.has(c.id)) continue;
        have.add(c.id);
        const row = db.get<{ id: string }>('SELECT id FROM fed_cards WHERE peer_id = ? AND remote_id = ?', peer.id, c.id);
        if (row) db.run('UPDATE fed_cards SET data = ?, fetched_at = ? WHERE id = ?', JSON.stringify(c), stamp, row.id);
        else db.run('INSERT INTO fed_cards (id, peer_id, remote_id, data, fetched_at) VALUES (?, ?, ?, ?, ?)', uid('fedc_'), peer.id, c.id, JSON.stringify(c), stamp);
      }
      // consent withdrawn over there: the card disappears here at the next sync (docs/FEDERATION.md says how long that can take)
      if (!truncated) for (const r of db.all<{ remote_id: string }>('SELECT remote_id FROM fed_cards WHERE peer_id = ?', peer.id)) if (!have.has(r.remote_id)) db.run('DELETE FROM fed_cards WHERE peer_id = ? AND remote_id = ?', peer.id, r.remote_id);
      db.run("UPDATE fed_peers SET name = ?, last_sync_at = ?, last_ok_at = ?, last_error = '', roles_count = ?, cards_count = ? WHERE id = ?", first.instance.name, stamp, stamp, seen.size, have.size, peer.id);
    });
    repo.dedupeJobs(db);
    return { peerId: peer.id, ok: true, roles: roles.length, cards: cards.length, truncated };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    db.run('UPDATE fed_peers SET last_sync_at = ?, last_error = ? WHERE id = ?', nowIso(), error.slice(0, 300), peer.id);
    return { peerId: peer.id, ok: false, error };
  }
}

export async function syncAll(db: Db, net: FedNet = fedDeps.net): Promise<SyncResult[]> {
  const out: SyncResult[] = [];
  for (const p of listPeers(db)) out.push(await syncPeer(db, p, net));
  return out;
}

// ---------------------------------------------------------------- matching imported cards against our roles

type RoleRecord = NonNullable<ReturnType<typeof repo.getRole>>;

function cardProfile(c: FeedCard): CandidateProfile {
  return { ...emptyProfile(), seniority: c.seniority as CandidateProfile['seniority'], yearsExperience: c.yearsExperience, skills: c.skills, industries: c.industries, location: c.location, remotePref: c.remotePref as CandidateProfile['remotePref'], openness: c.openness as CandidateProfile['openness'], completeness: 0.8 };
}

export interface FedMatch {
  cardId: string; home: { peerId: string; name: string; host: string }; fit: string; score: number; mustHavesMet: string; topReasons: string[]; gaps: string[];
  summary: string; seniority: string; yearsExperience: number; location: string; skills: string[]; introStatus: string | null;
}

/** Imported cards ranked for one of our roles. Always blind (a card has no name); the same matcher as local candidates, so the same rules apply. */
export async function matchFederatedCards(db: Db, role: RoleRecord, brief: HiringBrief = role.brief): Promise<FedMatch[]> {
  const rows = db.all<{ id: string; remote_id: string; data: string; peer_id: string; name: string; base_url: string }>('SELECT c.id, c.remote_id, c.data, c.peer_id, p.name, p.base_url FROM fed_cards c JOIN fed_peers p ON p.id = c.peer_id ORDER BY c.id');
  const cards = new Map(rows.map((r) => [r.id, { row: r, card: JSON.parse(r.data) as FeedCard }]));
  const recs = [...cards].map(([id, { card }]) => ({ id, name: 'Remote candidate', source: 'network' as const, profile: cardProfile(card), stage: 'new' as const }));
  const ranked = await matchCandidates(brief, recs, { embed: (t) => embed(db, t), embedDoc: (t) => embedCached(db, t), blind: true, min: 38, limit: 40 });
  const intros = new Map(db.all<{ card_ref: string; status: string }>("SELECT card_ref, status FROM fed_intros WHERE direction = 'out' AND role_ref = ?", role.id).map((i) => [i.card_ref, i.status]));
  const out = ranked.map((m, i): FedMatch => {
    const { row, card } = cards.get(m.candidateId)!;
    logDecision(db, {
      kind: 'federated.shortlist.produced', subject: `card:${row.remote_id}`, actor: role.ownerId, ref: role.id, dedupe: true,
      inputs: { basis: MATCH_BASIS, rank: i + 1, of: ranked.length, home: new URL(row.base_url).host, criteriaScored: m.criteria.length, mustHavesMet: m.mustHavesMet },
      reasons: [...(m.topReasons ?? []), ...(m.gaps ?? []).map((g) => `gap: ${g}`)], outcome: { score: m.score, fit: m.fit },
    });
    return {
      cardId: m.candidateId, home: { peerId: row.peer_id, name: row.name, host: new URL(row.base_url).host }, fit: m.fit, score: m.score, mustHavesMet: m.mustHavesMet ?? '',
      topReasons: m.topReasons ?? [], gaps: m.gaps ?? [], seniority: card.seniority, yearsExperience: card.yearsExperience, location: card.location, skills: card.skills,
      summary: `${card.yearsExperience} years, ${card.seniority}. ${card.skills.slice(0, 3).join(', ')}.`, introStatus: intros.get(row.remote_id) ?? null,
    };
  });
  return out;
}

export const setFederationShare = (db: Db, userId: string, on: boolean): void => void db.run('UPDATE candidates SET federation_share = ? WHERE user_id = ?', on ? 1 : 0, userId);
export function federationConsent(db: Db, userId: string): { discoverable: boolean; shareAcrossInstances: boolean; active: boolean } {
  const r = db.get<{ network_opt_in: number; federation_share: number }>('SELECT network_opt_in, federation_share FROM candidates WHERE user_id = ?', userId);
  const d = !!r?.network_opt_in;
  const sh = !!r?.federation_share;
  return { discoverable: d, shareAcrossInstances: sh, active: d && sh };
}

