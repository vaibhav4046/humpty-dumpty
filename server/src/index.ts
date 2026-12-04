import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { adminWarning, purgeExpired } from './auth.ts';
import { backupAndUpload, restoreIfMissing } from './backup.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { startAutopilot } from './autopilot.ts';
import { startFederation } from './federation.intro.ts';
import { startJobScanner } from './ingest.ts';
import { REPROBE_MS, probeLlm, startupWarnings, warmUp } from './llm.ts';
import { deliverPending, mailMode } from './mailer.ts';
import { seedDatabase } from './seed.ts';
import { applyInstanceSettings, liveJobsEnv } from './settings.ts';
import { processDueIntros, runAllDigests } from './services.ts';

if (config.backupUrl) {
  // Ephemeral hosts lose the disk on redeploy: restore the newest off-host backup BEFORE opening the database (only if it is missing or empty).
  const r = await restoreIfMissing();
  process.stdout.write(`[hd] backup restore: ${r.reason}
`);
}
const db = openDb();
applyInstanceSettings(db); // operator overrides (demo mode, scan cadence, sources) win over the environment
const seeded = seedDatabase(db);
const log = (m: string): void => void process.stdout.write(`[hd] ${m}\n`);
log(`database ready (${seeded.jobs} jobs, ${seeded.candidates} demo candidates added)`);

const llm = await probeLlm();
log(`llm: ${llm.provider}/${llm.model} ${llm.available ? 'ready' : `offline brain in use (${llm.note})`}`);

for (const w of startupWarnings()) log(w);
const noAdmin = adminWarning();
if (noAdmin) log(noAdmin);
if (llm.available) void warmUp().then(() => log('llm: model warm'));
const app = createApp(db);
const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => log(`listening on http://localhost:${info.port}`));

const timers: NodeJS.Timeout[] = [];
timers.push(setInterval(() => void processDueIntros(db).catch((e) => log(`intro tick failed: ${String(e)}`)), 2000));
timers.push(setInterval(() => void probeLlm(REPROBE_MS).then((st) => (st.available ? warmUp() : undefined)), 60_000));
if (config.digestEveryHours > 0) timers.push(setInterval(() => void runAllDigests(db).catch((e) => log(`digest failed: ${String(e)}`)), config.digestEveryHours * 3600_000));
// First batch of boards + feeds starts now in the background (startup is not blocked); the rest of the registry follows each cycle.
// Started whenever HD_LIVE_JOBS is on: the operator's source switches and cadence are read live on each tick.
if (liveJobsEnv()) timers.push(...startJobScanner(db, log));

if (mailMode() !== 'none') {
  log(`mail: delivering through ${mailMode() === 'http' ? `HTTP (${config.mailProvider})` : 'SMTP'} as ${config.mailFrom}`);
  timers.push(setInterval(() => void deliverPending(db).then((r) => r.failed && log(`mail: ${r.failed} delivery attempt(s) failed, will retry`)).catch((e) => log(`mail failed: ${String(e)}`)), 15_000));
} else {
  log('mail: email is not configured (no HD_SMTP_URL / HD_MAIL_HTTP_URL), emails stay in the in-app outbox');
}
timers.push(setInterval(() => purgeExpired(db), 3600_000));
timers.push(...startAutopilot(db, log));
timers.push(...startFederation(db, log)); // key pair on first boot, scheduled pulls from peers
if (config.backupEveryHours > 0) {
  timers.push(setInterval(() => void backupAndUpload(db).then((r) => log(`backup: ${r.file}${r.remote ? (r.remote.ok ? ' (uploaded)' : ` (upload failed: ${r.remote.error})`) : ''}`)).catch((e) => log(`backup failed: ${String(e)}`)), config.backupEveryHours * 3600_000));
}

function shutdown(): void {
  for (const t of timers) clearInterval(t);
  server.close();
  const finish = (): void => { db.close(); process.exit(0); };
  if (!config.backupUrl) return finish();
  // ephemeral hosts stop with SIGTERM: push one last copy off-host, but never hang the stop
  setTimeout(finish, 10_000).unref();
  void backupAndUpload(db).then((r) => log(`final backup: ${r.remote?.ok ? 'uploaded' : `not uploaded (${r.remote?.error})`}`)).catch(() => undefined).finally(finish);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
