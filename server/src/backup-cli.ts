import { backupAndUpload } from './backup.ts';
import { openDb } from './db.ts';

const db = openDb();
const { file, remote } = await backupAndUpload(db);
process.stdout.write(`backup written: ${file}\n`);
if (remote) process.stdout.write(remote.ok ? 'backup uploaded to HD_BACKUP_URL\n' : `backup upload FAILED: ${remote.error}\n`);
db.close();
if (remote && !remote.ok) process.exitCode = 1;
