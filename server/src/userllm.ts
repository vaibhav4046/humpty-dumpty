import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { completeChat, getLlmStatus } from './llm.ts';
import type { LlmTarget } from './llm.ts';
import { open, seal } from './secrets.ts';

// A person's own model (bring your own key). Resolution order for everything that person's agent does:
// their own model -> the operator's model -> the offline rules brain (the last two are llm.ts as before).

export const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;

export interface UserLlmRow {
  user_id: string; provider: 'claude' | 'openai'; base_url: string; model: string; key_enc: string; key_hint: string;
  created_at: string; updated_at: string; last_ok_at: string | null; last_error: string;
}

const aad = (userId: string): string => `${userId}|llm`;
export const LOST_KEY = 'Your saved key can no longer be read (the server secret changed). Enter it again.';

export const getUserLlmRow = (db: Db, userId: string): UserLlmRow | undefined => db.get<UserLlmRow>('SELECT * FROM user_llm WHERE user_id = ?', userId);

/** The decrypted key, or null when it cannot be opened (secret key lost or rotated). */
export function userKey(row: UserLlmRow): string | null {
  try { return open(row.key_enc, aad(row.user_id)); } catch { return null; }
}

/** The person's own model if they set one and its key still opens, else the operator's model (kind 'off' when there is none). */
export function llmFor(db: Db, userId: string): LlmTarget {
  const row = getUserLlmRow(db, userId);
  const key = row ? userKey(row) : null;
  if (row && key) return { kind: row.provider, baseUrl: row.base_url, model: row.model, apiKey: key, source: 'user' };
  const s = getLlmStatus();
  const kind = (['claude', 'openai', 'ollama'] as const).find((k) => k === s.provider) ?? 'off';
  return { kind, baseUrl: '', model: s.model, source: 'operator' };
}

export interface SaveInput { provider: 'claude' | 'openai'; model: string; baseUrl?: string; apiKey?: string }

/** Creates or replaces the row. `apiKey` may be omitted on an update to keep the stored one; returns false when there is none to keep. */
export function saveUserLlm(db: Db, userId: string, b: SaveInput): boolean {
  const prev = getUserLlmRow(db, userId);
  const key = b.apiKey ?? (prev ? userKey(prev) : null);
  if (!key) return false;
  const now = nowIso();
  db.run(
    `INSERT INTO user_llm (user_id, provider, base_url, model, key_enc, key_hint, created_at, updated_at, last_ok_at, last_error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, '')
     ON CONFLICT(user_id) DO UPDATE SET provider = excluded.provider, base_url = excluded.base_url, model = excluded.model,
       key_enc = excluded.key_enc, key_hint = excluded.key_hint, updated_at = excluded.updated_at, last_ok_at = NULL, last_error = ''`,
    userId, b.provider, b.provider === 'claude' ? '' : (b.baseUrl ?? ''), b.model, seal(key, aad(userId)), key.slice(-4), now, now,
  );
  return true;
}

export const deleteUserLlm = (db: Db, userId: string): void => db.run('DELETE FROM user_llm WHERE user_id = ?', userId);

/** A plain-language reason for a failed call. Never echoes the provider's body (it can contain the key or the prompt). */
export function explainLlmError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const status = (e as { status?: number }).status ?? Number(/HTTP (\d{3})/.exec(msg)?.[1] ?? 0);
  if (status === 401 || status === 403) return 'key rejected';
  if (status === 404) return 'model not found';
  if (status === 429) return 'rate limited by the provider, try again later';
  if (status) return `the provider answered HTTP ${status}`;
  if (/^blocked:/.test(msg)) return 'could not reach: that address is on a private network';
  if (/timeout|abort/i.test(msg)) return 'could not reach: the provider did not answer in time';
  return 'could not reach the provider';
}

/** One tiny real call. Stores the outcome on the row. */
export async function testUserLlm(db: Db, userId: string): Promise<{ ok: boolean; message: string }> {
  const row = getUserLlmRow(db, userId);
  if (!row) return { ok: false, message: 'no model saved' };
  const t = llmFor(db, userId);
  if (t.source !== 'user') {
    db.run('UPDATE user_llm SET last_error = ? WHERE user_id = ?', LOST_KEY, userId);
    return { ok: false, message: LOST_KEY };
  }
  try {
    const out = await completeChat([{ role: 'user', content: 'Reply with the single word: ok' }], { target: t, maxTokens: 16, temperature: 0, timeoutMs: 30_000, firstTokenMs: 30_000 });
    db.run("UPDATE user_llm SET last_ok_at = ?, last_error = '' WHERE user_id = ?", nowIso(), userId);
    return { ok: true, message: out ? 'connected: the model answered' : 'connected (the reply was empty, which some reasoning models do on tiny tests)' };
  } catch (e) {
    const message = explainLlmError(e);
    db.run('UPDATE user_llm SET last_error = ? WHERE user_id = ?', message, userId);
    return { ok: false, message };
  }
}
