import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { config } from './config.ts';
import { open, resetSecretKey, seal } from './secrets.ts';

const savedDir = config.dataDir;
const savedEnv = process.env.HD_SECRET_KEY;
afterEach(() => {
  config.dataDir = savedDir;
  if (savedEnv === undefined) delete process.env.HD_SECRET_KEY; else process.env.HD_SECRET_KEY = savedEnv;
  resetSecretKey();
});

const freshDir = (): string => { const d = mkdtempSync(join(tmpdir(), 'hd-secret-')); config.dataDir = d; delete process.env.HD_SECRET_KEY; resetSecretKey(); return d; };

test('seal/open round trip; the key file is created once, 32 bytes, and reused', () => {
  const dir = freshDir();
  const s = seal('sk-test-1234', 'u1|llm');
  assert.doesNotMatch(s, /sk-test/);
  assert.equal(JSON.parse(s).v, 1);
  const key = readFileSync(join(dir, 'secret.key'));
  assert.equal(key.length, 32);
  if (process.platform !== 'win32') assert.equal(statSync(join(dir, 'secret.key')).mode & 0o777, 0o600);
  resetSecretKey(); // a restart reads the same file
  assert.equal(open(s, 'u1|llm'), 'sk-test-1234');
  assert.deepEqual(readFileSync(join(dir, 'secret.key')), key, 'the existing key is never overwritten');
  assert.notEqual(seal('x', 'a'), seal('x', 'a'), 'fresh IV each time');
});

test('open refuses a different owner (AAD), an edited ciphertext and a different key', () => {
  freshDir();
  const s = seal('sk-test-1234', 'u1|llm');
  assert.throws(() => open(s, 'u2|llm'));
  const o = JSON.parse(s);
  const ct = Buffer.from(o.ct, 'base64'); ct[0] ^= 1;
  assert.throws(() => open(JSON.stringify({ ...o, ct: ct.toString('base64') }), 'u1|llm'));
  freshDir(); // lost key file = new key
  assert.throws(() => open(s, 'u1|llm'));
});

test('HD_SECRET_KEY overrides the file and must be 32 bytes', () => {
  freshDir();
  process.env.HD_SECRET_KEY = randomBytes(32).toString('base64');
  resetSecretKey();
  const s = seal('k', 'a');
  resetSecretKey();
  assert.equal(open(s, 'a'), 'k');
  process.env.HD_SECRET_KEY = randomBytes(16).toString('base64');
  resetSecretKey();
  assert.throws(() => seal('k', 'a'), /32 random bytes/);
});
