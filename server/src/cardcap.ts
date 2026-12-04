import { config } from './config.ts';
import type { Db } from './db.ts';
import { logDecision } from './audit.ts';
import { HttpError } from './routes/util.ts';

// Per-account read cap on candidate cards (SECURITY-FINDINGS O-02). Without it any company account, which anyone can open, could page
// through every discoverable candidate by creating roles that match them. Product decision: a company reads up to HD_CARD_READS_PER_DAY
// (default 200) distinct candidates per rolling 24 hours; cards it already read stay readable, new ones beyond the cap are withheld, and
// when nothing at all can be shown the answer is 429. Demo candidates are fictional and do not count.

const DAY_MS = 24 * 3600_000;
interface Card { candidateId: string; isDemo?: boolean; source?: string }

export function capCards<T extends Card>(db: Db, ownerId: string, roleId: string, items: T[]): { items: T[]; withheld: number } {
  const cap = config.cardReadsPerDay;
  const now = Date.now();
  const viewed = new Set(db.all<{ candidate_id: string }>('SELECT candidate_id FROM card_views WHERE owner_id = ? AND seen_at > ?', ownerId, now - DAY_MS).map((r) => r.candidate_id));
  let allowance = Math.max(0, cap - viewed.size);
  const kept: T[] = [];
  const fresh: string[] = [];
  let withheld = 0;
  for (const it of items) {
    if (it.isDemo || it.source === 'seed' || viewed.has(it.candidateId)) kept.push(it);
    else if (allowance > 0) { allowance--; fresh.push(it.candidateId); kept.push(it); }
    else withheld++;
  }
  if (withheld > 0 && kept.length === 0) throw new HttpError(429, `you have read ${cap} candidate cards in the last 24 hours, which is the daily limit; try again tomorrow`);
  if (fresh.length) {
    db.tx(() => { for (const id of fresh) db.run('INSERT INTO card_views (owner_id, candidate_id, seen_at) VALUES (?, ?, ?) ON CONFLICT(owner_id, candidate_id) DO UPDATE SET seen_at = excluded.seen_at', ownerId, id, now); });
    logDecision(db, {
      kind: 'cards.viewed', subject: ownerId, actor: ownerId, ref: roleId, automated: false,
      inputs: { candidateIds: fresh, cap, distinctInWindow: viewed.size + fresh.length }, outcome: { newlyViewed: fresh.length, withheld },
    });
  }
  return { items: kept, withheld };
}

/** The extra response fields when some cards were held back. */
export const cappedFields = (withheld: number): { capped?: true; hiddenByCap?: number } => (withheld > 0 ? { capped: true, hiddenByCap: withheld } : {});
