import { createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { Db } from './db.ts';

// Identity and signatures for instance-to-instance messages. Ed25519 through node:crypto, no dependency. Protocol: docs/FEDERATION.md.

export const PROTOCOL = 'humpty-federation/1';
const KEY = 'fed:identity';

export interface Identity {
  /** `hdf_` + the first 32 hex chars of sha256(public key): the id is derived from the key, so a peer cannot claim an id it holds no key for */
  id: string;
  /** SPKI DER, base64 */
  publicKey: string;
  privateKey: KeyObject;
  /** local secret for deriving opaque card ids; never leaves this instance */
  secret: Buffer;
}

export const instanceIdOf = (publicKeyB64: string): string => `hdf_${createHash('sha256').update(Buffer.from(publicKeyB64, 'base64')).digest('hex').slice(0, 32)}`;

const cache = new WeakMap<Db, Identity>();

/** The instance key pair, created on first use and stored in kv (so it travels with the database and its backups). */
export function getIdentity(db: Db): Identity {
  const hit = cache.get(db);
  if (hit) return hit;
  let raw = db.kvGet(KEY);
  if (!raw) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    raw = JSON.stringify({ priv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') });
    db.kvSet(KEY, raw);
  }
  const { priv, pub } = JSON.parse(raw) as { priv: string; pub: string };
  const privDer = Buffer.from(priv, 'base64');
  const id: Identity = {
    id: instanceIdOf(pub), publicKey: pub, secret: createHash('sha256').update(privDer).digest(),
    privateKey: createPrivateKey({ key: privDer, format: 'der', type: 'pkcs8' }),
  };
  cache.set(db, id);
  return id;
}

/** JSON with sorted keys and no whitespace, so both sides sign and verify the same bytes. */
export function canonicalize(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => canonicalize(x === undefined ? null : x)).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalize(o[k])}`).join(',')}}`;
}

/** Adds `signature` (base64url Ed25519 over the canonical JSON of everything else). */
export function signDoc<T extends Record<string, unknown>>(id: Identity, doc: T): T & { signature: string } {
  return { ...doc, signature: sign(null, Buffer.from(canonicalize(doc)), id.privateKey).toString('base64url') };
}

/** True only for a well-formed Ed25519 key and a signature that matches the document minus its `signature` field. Never throws. */
export function verifyDoc(publicKeyB64: string, signed: unknown): boolean {
  try {
    if (typeof signed !== 'object' || signed === null) return false;
    const { signature, ...doc } = signed as Record<string, unknown>;
    if (typeof signature !== 'string' || signature.length > 200) return false;
    const key = createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519') return false;
    return verify(null, Buffer.from(canonicalize(doc)), key, Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
}

/** Opaque, stable, per-instance id for a candidate's public card. Not reversible by a peer, and different on every instance. */
export const cardIdFor = (id: Identity, candidateId: string): string => createHmac('sha256', id.secret).update(`card:${candidateId}`).digest('hex').slice(0, 24);

export const newNonce = (): string => randomBytes(16).toString('hex');
