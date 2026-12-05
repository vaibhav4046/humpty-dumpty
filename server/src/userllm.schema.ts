// A person's own model (bring your own key). The key is sealed with secrets.ts; the sealing key is not in the database.
// ON DELETE CASCADE: erasing the user removes the row (foreign_keys is ON).
export const USER_LLM_SCHEMA = `
CREATE TABLE IF NOT EXISTS user_llm (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('claude', 'openai')),
  base_url TEXT NOT NULL DEFAULT '', model TEXT NOT NULL, key_enc TEXT NOT NULL, key_hint TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_ok_at TEXT, last_error TEXT NOT NULL DEFAULT ''
);
`;
