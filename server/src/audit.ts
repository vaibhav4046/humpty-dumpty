import { createHash } from 'node:crypto';
import type { Db } from './db.ts';
import { nowIso } from './db.ts';

// Append-only log of automated decisions (EU AI Act groundwork, see docs/COMPLIANCE.md). Ids and numbers only: no names, emails or CV text.
// Tamper-evident, not tamper-proof: every row carries the hash of the one before it, and SQLite triggers refuse UPDATE and DELETE of the
// decision columns. Someone with write access to the database file can still rewrite the whole chain.

/** The scoring formula, written once so each logged row says what produced the number. */
export const MATCH_BASIS = 'rules-based score (skills 34%, semantic 18%, level 18%, place 10%, pay 10%, goals 10%), then dealbreaker, vote and bounded learned adjustments; see docs/API-MATCHING.md';

export type DecisionKind =
  | 'match.scored' | 'shortlist.produced' | 'intro.requested' | 'intro.answered' | 'intro.withdrawn'
  | 'federated.shortlist.produced' | 'federated.intro.requested' | 'federated.intro.received' | 'federated.intro.answered'
  | 'override.job_vote' | 'cards.viewed'
  | 'model.set' | 'model.tested' | 'model.removed';

export interface DecisionInput {
  kind: DecisionKind;
  /** the person the decision is about (a user id, or `card:<id>` for a remote person we only know by card) */
  subject: string;
  /** who or what triggered it: a user id, `peer:<id>`, or 'system' */
  actor?: string;
  /** role or job or intro id the decision concerns */
  ref?: string;
  /** false = a person made this choice (accepting an intro, voting a role down); true = the software ranked or scored */
  automated?: boolean;
  inputs: Record<string, unknown>;
  reasons?: string[];
  outcome: Record<string, unknown>;
  /** skip the row when the newest one for the same kind, subject and ref says exactly the same (a page refresh is not a new decision) */
  dedupe?: boolean;
}

export interface DecisionRow {
  id: number; ts: string; kind: DecisionKind; subject: string; actor: string; ref: string; automated: boolean;
  inputs: Record<string, unknown>; reasons: string[]; outcome: Record<string, unknown>;
}

interface RawRow { id: number; ts: string; kind: string; subject: string; actor: string; ref: string; automated: number; inputs: string; reasons: string; outcome: string; prev_hash: string; hash: string }

const REASON_MAX = 4;
const REASON_LEN = 160;
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const chainInput = (prev: string, r: Pick<RawRow, 'ts' | 'kind' | 'ref' | 'automated' | 'inputs' | 'reasons' | 'outcome'>): string =>
  sha(JSON.stringify([prev, r.ts, r.kind, r.ref, r.automated, r.inputs, r.reasons, r.outcome]));

/** Writes one decision. Never throws: a logging failure must not break the request that caused it. Returns the new row id, or null. */
export function logDecision(db: Db, d: DecisionInput): number | null {
  try {
    const inputs = JSON.stringify(d.inputs);
    const reasons = JSON.stringify((d.reasons ?? []).slice(0, REASON_MAX).map((r) => r.slice(0, REASON_LEN)));
    const outcome = JSON.stringify(d.outcome);
    const ref = d.ref ?? '';
    if (d.dedupe) {
      const last = db.get<Pick<RawRow, 'inputs' | 'reasons' | 'outcome'>>('SELECT inputs, reasons, outcome FROM audit_log WHERE kind = ? AND subject = ? AND ref = ? ORDER BY id DESC LIMIT 1', d.kind, d.subject, ref);
      if (last && last.inputs === inputs && last.reasons === reasons && last.outcome === outcome) return null;
    }
    return db.tx(() => {
      const prev = db.get<{ hash: string }>('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1')?.hash ?? '';
      const row = { ts: nowIso(), kind: d.kind, ref, automated: d.automated === false ? 0 : 1, inputs, reasons, outcome };
      db.run('INSERT INTO audit_log (ts, kind, subject, actor, ref, automated, inputs, reasons, outcome, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        row.ts, row.kind, d.subject, d.actor ?? 'system', row.ref, row.automated, row.inputs, row.reasons, row.outcome, prev, chainInput(prev, row));
      return db.get<{ id: number }>('SELECT last_insert_rowid() AS id')?.id ?? null;
    });
  } catch (e) {
    process.stderr.write(`[audit] could not log ${d.kind}: ${e instanceof Error ? e.message : String(e)}\n`);
    return null;
  }
}

const toRow = (r: RawRow): DecisionRow => ({
  id: r.id, ts: r.ts, kind: r.kind as DecisionKind, subject: r.subject, actor: r.actor, ref: r.ref, automated: !!r.automated,
  inputs: JSON.parse(r.inputs), reasons: JSON.parse(r.reasons), outcome: JSON.parse(r.outcome),
});

/** Decisions about a person (`as: 'subject'`) or triggered by them (`as: 'actor'`), newest first. `before` is a row id for paging. */
export function decisionsFor(db: Db, userId: string, o: { as?: 'subject' | 'actor'; limit?: number; before?: number } = {}): DecisionRow[] {
  const col = o.as === 'actor' ? 'actor' : 'subject';
  const limit = Math.max(1, Math.min(1000, Math.floor(o.limit ?? 100)));
  const rows = db.all<RawRow>(`SELECT * FROM audit_log WHERE ${col} = ? AND id < ? ORDER BY id DESC LIMIT ?`, userId, o.before ?? Number.MAX_SAFE_INTEGER, limit);
  return rows.map(toRow);
}

export interface ChainReport { ok: boolean; rows: number; brokenAt: number | null }

/** Recomputes the hash chain. A deleted, edited or reordered row (outside the two erasable columns) shows up as `brokenAt`. */
export function verifyAuditChain(db: Db): ChainReport {
  let prev = '';
  let rows = 0;
  for (const r of db.all<RawRow>('SELECT * FROM audit_log ORDER BY id')) {
    rows++;
    if (r.prev_hash !== prev || r.hash !== chainInput(prev, r)) return { ok: false, rows, brokenAt: r.id };
    prev = r.hash;
  }
  return { ok: true, rows, brokenAt: null };
}

/** What a person can do about each kind of decision. Shown next to every row of GET /api/me/decisions. */
export const OVERRIDE: Record<DecisionKind, string> = {
  'match.scored': 'Vote a role down or hide it from your matches. The ranking learns from that and never applies, requests or sends anything for you.',
  'shortlist.produced': 'A person at the employer reads the list and chooses. You can set yourself to "not looking" or switch off discoverable in Humpty and you stop appearing.',
  'intro.requested': 'Nothing is shared with the employer unless you accept. You can decline, or ignore the request.',
  'intro.answered': 'This was your own answer. After a yes you can still withdraw the introduction.',
  'intro.withdrawn': 'This was your own choice.',
  'federated.shortlist.produced': 'Candidates from other servers appear only because they chose to share across instances. They can switch that off at any time.',
  'federated.intro.requested': 'The candidate answers on their home server. Nothing is released unless they say yes.',
  'federated.intro.received': 'You can accept or decline. Nothing about you is released unless you accept.',
  'federated.intro.answered': 'This was your own answer.',
  'override.job_vote': 'This was your own choice. Vote again to change it.',
  'cards.viewed': 'These are the candidate cards your account opened. A company account has a daily cap on how many different candidates it can read.',
  'model.set': 'You chose this model for your agent. Remove it on the account page to go back to the server model.',
  'model.tested': 'A one-line test call you started. Nothing about you was sent.',
  'model.removed': 'This was your own choice.',
};
