// Test helper (not a test file): give a role a company its owner has verified, as a finished domain claim would.
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import * as repo from './repo.ts';

export function verifyRoleCompany(db: Db, roleId: string, domain = `${roleId.toLowerCase().replace(/[^a-z0-9]/g, '')}.example`): string {
  const role = repo.getRole(db, roleId);
  if (!role) throw new Error('role not found');
  const id = `co_t_${roleId}`;
  db.run('INSERT OR IGNORE INTO companies (id, domain, name, claimed_by, claimed_at, created_at, domain_match) VALUES (?, ?, ?, ?, ?, ?, 1)', id, domain, role.company, role.ownerId, nowIso(), nowIso());
  db.run('UPDATE roles SET company_id = ? WHERE id = ?', id, roleId);
  return id;
}
