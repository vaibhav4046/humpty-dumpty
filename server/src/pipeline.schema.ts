// Hiring pipeline tables: every stage change as an event (funnel analytics) and a log of webhook deliveries with retries.
// Additive and idempotent, executed from Db.migrate(). roles.company_id is added there with the other ADD COLUMN lines.
export const PIPELINE_SCHEMA = `
CREATE TABLE IF NOT EXISTS pipeline_events (
  id TEXT PRIMARY KEY, role_id TEXT NOT NULL, candidate_id TEXT NOT NULL, from_stage TEXT, to_stage TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL DEFAULT 'system', at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pipeline_events ON pipeline_events (role_id, candidate_id, at);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL, owner_id TEXT NOT NULL, event TEXT NOT NULL, status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, http_status INTEGER, error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries ON webhook_deliveries (owner_id, created_at);
`;
