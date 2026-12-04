import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backupAndUpload, backupDb, restoreIfMissing, uploadBackup } from './backup.ts';
import { openDb } from './db.ts';
import { seedDatabase } from './seed.ts';

interface Storage { url: string; object: () => Buffer | null; puts: () => number; setObject: (b: Buffer | null) => void; close: () => Promise<void> }

/** fake object store: one object at /bucket/hd.db, bearer "tok" required */
function storage(): Promise<Storage> {
  let obj: Buffer | null = null;
  let puts = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (req.url !== '/bucket/hd.db') { res.writeHead(404); res.end(); return; }
      if (req.headers.authorization !== 'Bearer tok') { res.writeHead(401); res.end('nope'); return; }
      if (req.method === 'PUT') { obj = Buffer.concat(chunks); puts++; res.writeHead(200); res.end(); return; }
      if (req.method === 'GET') { if (!obj) { res.writeHead(404); res.end(); return; } res.writeHead(200); res.end(obj); return; }
      res.writeHead(405); res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/bucket/hd.db`,
    object: () => obj, puts: () => puts, setObject: (b) => { obj = b; },
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  })));
}

const tmp = (): string => mkdtempSync(join(tmpdir(), 'hd-backup-'));

test('upload then restore on an empty data dir brings the data back', async () => {
  const s = await storage();
  try {
    const db = openDb(':memory:');
    seedDatabase(db);
    const jobs = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM jobs')!.n;
    assert.ok(jobs > 0);
    const dir = tmp();
    const file = backupDb(db, join(dir, 'backups'));
    assert.deepEqual(await uploadBackup(file, { url: s.url, token: 'tok' }), { ok: true });
    assert.ok(s.object() && s.object()!.length > 0);

    const target = join(tmp(), 'humpty.db'); // missing file
    const r = await restoreIfMissing(target, { url: s.url, token: 'tok' });
    assert.equal(r.restored, true, r.reason);
    const restored = new DatabaseSync(target);
    assert.equal((restored.prepare('SELECT COUNT(*) AS n FROM jobs').get() as { n: number }).n, jobs);
    restored.close();
    assert.ok(!existsSync(`${target}.restore`), 'temp file cleaned up');

    // zero-byte file also counts as missing
    const empty = join(tmp(), 'humpty.db');
    writeFileSync(empty, '');
    assert.equal((await restoreIfMissing(empty, { url: s.url, token: 'tok' })).restored, true);
  } finally { await s.close(); }
});

test('restore never overwrites an existing database', async () => {
  const s = await storage();
  try {
    const db = openDb(':memory:');
    const file = backupDb(db, join(tmp(), 'b'));
    await uploadBackup(file, { url: s.url, token: 'tok' });
    const target = join(tmp(), 'humpty.db');
    writeFileSync(target, 'existing-data-not-sqlite');
    const r = await restoreIfMissing(target, { url: s.url, token: 'tok' });
    assert.equal(r.restored, false);
    assert.match(r.reason, /already present/);
  } finally { await s.close(); }
});

test('restore: no remote backup yet, garbage object, wrong token, unset URL all leave no file', async () => {
  const s = await storage();
  try {
    const t1 = join(tmp(), 'humpty.db');
    assert.match((await restoreIfMissing(t1, { url: s.url, token: 'tok' })).reason, /no remote backup yet/);
    s.setObject(Buffer.from('<html>not a db</html>'));
    assert.match((await restoreIfMissing(t1, { url: s.url, token: 'tok' })).reason, /not a SQLite database/);
    s.setObject(Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(200, 7)])); // right magic, corrupt body
    assert.equal((await restoreIfMissing(t1, { url: s.url, token: 'tok' })).restored, false);
    assert.match((await restoreIfMissing(t1, { url: s.url, token: 'wrong' })).reason, /HTTP 401/);
    assert.match((await restoreIfMissing(t1, {})).reason, /not set/);
    assert.ok(!existsSync(t1) && !existsSync(`${t1}.restore`));
  } finally { await s.close(); }
});

test('backupAndUpload keeps the local backup and reports upload failure without leaking URL or token', async () => {
  const s = await storage();
  try {
    const db = openDb(':memory:');
    const bad = await uploadBackup(backupDb(db, join(tmp(), 'b')), { url: s.url, token: 'wrong-token' });
    assert.equal(bad.ok, false);
    assert.ok(!JSON.stringify(bad).includes('wrong-token'));
    // unreachable host: the error must not echo the presigned URL
    const dead = await uploadBackup(backupDb(db, join(tmp(), 'b2')), { url: 'http://127.0.0.1:1/x?X-Amz-Signature=SECRETSIG', token: 'tok' });
    assert.equal(dead.ok, false);
    assert.ok(!JSON.stringify(dead).includes('SECRETSIG'), JSON.stringify(dead));
    // non-https, non-loopback is refused
    const http = await uploadBackup(backupDb(db, join(tmp(), 'b3')), { url: 'http://example.com/x?sig=SECRETSIG' });
    assert.match(http.error ?? '', /must be https/);
    // no URL: no remote attempt, local file still written
    const dir = join(tmp(), 'b4');
    const r = await backupAndUpload(db, { url: '', dir });
    assert.equal(r.remote, null);
    assert.ok(existsSync(r.file));
  } finally { await s.close(); }
});
