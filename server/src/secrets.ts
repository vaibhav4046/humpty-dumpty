import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ensureDataDir } from './config.ts';

// Sealed secrets (a user's own model API key) with AES-256-GCM. The 32-byte key lives in `${HD_DATA_DIR}/secret.key` (created on first
// use, mode 0600) and never in the database, so a copy of humpty.db or a backup of it does not carry anything that opens the secrets.
// Hosts with an ephemeral disk set HD_SECRET_KEY (32 bytes, base64). If neither persists, saved keys become unreadable after a restart:
// open() throws, the caller treats the key as gone and the person is asked to enter it again. Nothing is lost but the key itself.

const KEY_BYTES = 32;
let cached: Buffer | null = null;

/** Tests only: forget the loaded key (after changing HD_SECRET_KEY or the data dir). */
export function resetSecretKey(): void {
  cached = null;
}

function loadKey(): Buffer {
  if (cached) return cached;
  const fromEnv = process.env.HD_SECRET_KEY;
  if (fromEnv) {
    const k = Buffer.from(fromEnv.trim(), 'base64');
    if (!/^[A-Za-z0-9+/]{43}=$/.test(fromEnv.trim()) || k.length !== KEY_BYTES || k.every((b) => b === 0)) throw new Error('HD_SECRET_KEY must be 32 random bytes, base64 encoded (openssl rand -base64 32)');
    return (cached = k);
  }
  const path = resolve(ensureDataDir(), 'secret.key');
  try {
    writeFileSync(path, randomBytes(KEY_BYTES), { flag: 'wx', mode: 0o600 }); // 'wx': never overwrite an existing key
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  const k = readFileSync(path);
  if (k.length !== KEY_BYTES) throw new Error(`${path} is not a 32-byte key; move it away to create a new one (saved secrets will need re-entering)`);
  return (cached = k);
}

/** Encrypts `plain`. `aad` binds the result to its owner and use (e.g. `userId|llm`): it cannot be pasted into another row. */
export function seal(plain: string, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', loadKey(), iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') });
}

/** Decrypts a seal() result. Throws when the key changed, the data was edited or `aad` does not match. */
export function open(sealed: string, aad: string): string {
  const o = JSON.parse(sealed) as { v?: number; iv?: string; tag?: string; ct?: string };
  if (o.v !== 1 || !o.iv || !o.tag || typeof o.ct !== 'string') throw new Error('unknown sealed format');
  const d = createDecipheriv('aes-256-gcm', loadKey(), Buffer.from(o.iv, 'base64'));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(Buffer.from(o.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(o.ct, 'base64')), d.final()]).toString('utf8');
}
