import { backupDb } from './backup.ts';
import { openDb } from './db.ts';

const db = openDb();
process.stdout.write(`backup written: ${backupDb(db)}\n`);
db.close();
