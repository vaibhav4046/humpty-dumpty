import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { purgeExpired } from './auth.ts';
import { backupDb } from './backup.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { scanLiveJobs } from './ingest.ts';
import { probeLlm, warmUp } from './llm.ts';
import { deliverPending, mailEnabled } from './mailer.ts';
import { seedDatabase } from './seed.ts';
import { processDueIntros, runAllDigests } from './services.ts';

const db = openDb();
const seeded = seedDatabase(db);
const log = (m: string): void => void process.stdout.write(`[hd] ${m}\n`);
log(`database ready (${seeded.jobs} jobs, ${seeded.candidates} demo candidates added)`);

const llm = await probeLlm();
log(`llm: ${llm.provider}/${llm.model} ${llm.available ? 'ready' : `offline brain in use (${llm.note})`}`);

if (llm.available) void warmUp().then(() => log('llm: model warm'));
const app = createApp(db);
const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => log(`listening on http://localhost:${info.port}`));

const timers: NodeJS.Timeout[] = [];
timers.push(setInterval(() => void processDueIntros(db).catch((e) => log(`intro tick failed: ${String(e)}`)), 2000));
timers.push(setInterval(() => void probeLlm().then((st) => (st.available ? warmUp() : undefined)), 60_000));
if (config.digestEveryHours > 0) timers.push(setInterval(() => void runAllDigests(db).catch((e) => log(`digest failed: ${String(e)}`)), config.digestEveryHours * 3600_000));
if (config.liveJobSources) {
  // First scan now, so a fresh install shows real jobs immediately instead of after a day of synthetic ones.
  void scanLiveJobs(db).then((r) => log(`job scan: ${r.map((x) => `${x.source} +${x.added}${x.removed ? ` -${x.removed}` : ''}${x.error ? ` (${x.error})` : ''}`).join(', ')}`)).catch((e) => log(`job scan failed: ${String(e)}`));
}
if (config.liveJobSources && config.jobScanEveryHours > 0) {
  timers.push(setInterval(() => void scanLiveJobs(db).catch((e) => log(`job scan failed: ${String(e)}`)), config.jobScanEveryHours * 3600_000));
}

if (mailEnabled()) {
  log(`mail: delivering through SMTP as ${config.mailFrom}`);
  timers.push(setInterval(() => void deliverPending(db).then((r) => r.failed && log(`mail: ${r.failed} delivery attempt(s) failed, will retry`)).catch((e) => log(`mail failed: ${String(e)}`)), 15_000));
} else {
  log('mail: no HD_SMTP_URL, emails stay in the in-app outbox');
}
timers.push(setInterval(() => purgeExpired(db), 3600_000));
if (config.backupEveryHours > 0) {
  timers.push(setInterval(() => { try { log(`backup: ${backupDb(db)}`); } catch (e) { log(`backup failed: ${String(e)}`); } }, config.backupEveryHours * 3600_000));
}

function shutdown(): void {
  for (const t of timers) clearInterval(t);
  server.close();
  db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
