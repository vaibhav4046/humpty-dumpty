import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupAndUpload, restoreIfMissing } from './backup.ts';
import { openDb } from './db.ts';
// @ts-expect-error plain JS module that ships to Cloudflare, no types
import worker from '../../deploy/cloudflare-backup/worker.js';

// The real server upload/restore code, talking to the real Worker handler through a fake KV namespace.
const kv = () => {
  const m = new Map<string, ArrayBuffer>();
  return { m, get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: ArrayBuffer) => void m.set(k, v) };
};
const URL_ = 'https://humpty-backup.example.workers.dev/';

test('Cloudflare Worker backup target: upload, restore on an empty disk, auth and junk are refused', async () => {
  const env = { BACKUP_TOKEN: 'tok-tok-tok-tok', BACKUP: kv() };
  const fetchImpl = ((u: string, init: RequestInit) => worker.fetch(new Request(u, init), env)) as typeof fetch;
  const dir = mkdtempSync(join(tmpdir(), 'hdbk-'));
  const db = openDb(':memory:');
  db.run("INSERT INTO kv (k, v) VALUES ('marker', 'kept')");
  const opts = { url: URL_, token: 'tok-tok-tok-tok', fetchImpl, dir };

  const dbPath = join(dir, 'restored', 'humpty.db');
  assert.match((await restoreIfMissing(dbPath, opts)).reason, /no remote backup yet \(HTTP 404\)/, 'nothing stored yet');

  const up = await backupAndUpload(db, opts);
  assert.equal(up.remote?.ok, true);
  assert.equal(env.BACKUP.m.size, 1);

  const r = await restoreIfMissing(dbPath, opts);
  assert.equal(r.restored, true, r.reason);
  assert.ok(existsSync(dbPath));
  assert.deepEqual(readFileSync(dbPath).subarray(0, 15).toString(), 'SQLite format 3');

  assert.equal((await restoreIfMissing(join(dir, 'x', 'humpty.db'), { ...opts, token: 'wrong' })).restored, false);
  assert.equal(env.BACKUP.m.size, 1);
  const junk = await fetchImpl(URL_, { method: 'PUT', headers: { authorization: 'Bearer tok-tok-tok-tok' }, body: 'not sqlite' });
  assert.equal(junk.status, 400, 'junk never replaces the good backup');
  assert.equal((await fetchImpl(URL_, { method: 'PUT', body: 'x' })).status, 401);
  assert.equal((await fetchImpl(URL_, { method: 'DELETE', headers: { authorization: 'Bearer tok-tok-tok-tok' } })).status, 405);
});
