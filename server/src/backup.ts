import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { config } from './config.ts';
import type { Db } from './db.ts';

/** Consistent online snapshot (VACUUM INTO works while the server is running). Keeps the newest `keep` files. */
export function backupDb(db: Db, dir = resolve(config.dataDir, 'backups'), keep = 7): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `humpty-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(2).toString('hex')}.db`);
  db.raw.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
  const old = readdirSync(dir).filter((f) => /^humpty-.*\.db$/.test(f)).sort().slice(0, -keep);
  for (const f of old) unlinkSync(join(dir, f));
  return file;
}
