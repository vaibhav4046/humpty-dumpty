// Phase 5 tables: federation, the domain-claim review queue and the audit log. Additive and idempotent (CREATE ... IF NOT EXISTS only),
// executed from Db.migrate(). The column candidates.federation_share is added there with the other ALTER TABLE ... ADD COLUMN lines.
//
// Erasure without touching routes/account.ts:
//  - fed_intros rows reference users(id) ON DELETE CASCADE, so deleting a user removes them (foreign_keys is ON).
//  - audit_log is append-only for everything that describes the decision; only `subject` and `actor` may change, and the trigger at
//    the bottom blanks them when the user row is deleted. The hash chain does not cover those two columns for that reason.
export const PHASE5_SCHEMA = `
CREATE TABLE IF NOT EXISTS fed_peers (
  id TEXT PRIMARY KEY, base_url TEXT UNIQUE NOT NULL, instance_id TEXT UNIQUE NOT NULL, public_key TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '', added_by TEXT, added_at TEXT NOT NULL,
  last_sync_at TEXT, last_ok_at TEXT, last_error TEXT NOT NULL DEFAULT '', roles_count INTEGER NOT NULL DEFAULT 0, cards_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS fed_cards (
  id TEXT PRIMARY KEY, peer_id TEXT NOT NULL, remote_id TEXT NOT NULL, data TEXT NOT NULL, fetched_at TEXT NOT NULL, UNIQUE (peer_id, remote_id)
);
CREATE TABLE IF NOT EXISTS fed_nonces (from_id TEXT NOT NULL, nonce TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (from_id, nonce));
CREATE TABLE IF NOT EXISTS fed_intros (
  id TEXT PRIMARY KEY,
  direction TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  candidate_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  role_ref TEXT NOT NULL, role_title TEXT NOT NULL DEFAULT '', role_company TEXT NOT NULL DEFAULT '',
  card_ref TEXT NOT NULL, pitch TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL, contact TEXT, error TEXT NOT NULL DEFAULT '',
  answer_sent INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, decided_at TEXT,
  UNIQUE (direction, peer_id, request_id), UNIQUE (direction, peer_id, role_ref, card_ref)
);
CREATE TABLE IF NOT EXISTS domain_reviews (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider TEXT NOT NULL, token TEXT NOT NULL, domain TEXT NOT NULL, company TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, decided_by TEXT, decided_at TEXT, UNIQUE (user_id, provider, token, domain)
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, kind TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '', automated INTEGER NOT NULL DEFAULT 1,
  inputs TEXT NOT NULL, reasons TEXT NOT NULL, outcome TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_subject ON audit_log (subject, id);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log (actor, id);
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE OF id, ts, kind, ref, automated, inputs, reasons, outcome, prev_hash, hash ON audit_log
  BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_erase_user AFTER DELETE ON users
  BEGIN
    UPDATE audit_log SET subject = 'erased' WHERE subject = OLD.id;
    UPDATE audit_log SET actor = 'erased' WHERE actor = OLD.id;
  END;
`;
