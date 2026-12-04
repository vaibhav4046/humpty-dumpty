#!/usr/bin/env node
// One-command start: `npm start`, `node scripts/humpty.mjs`, or `humpty-dumpty` after `npm link`.
// Builds the web app if web/dist is missing, picks a free port, starts the server and prints the URL. Opens nothing.
// HD_DATA_DIR defaults to ./data in the folder you run it from. PORT, if set, is used exactly (no fallback).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (msg) => { process.stderr.write(`humpty-dumpty: ${msg}\n`); process.exit(1); };

if (Number(process.versions.node.split('.')[0]) < 24) fail(`Node 24 or newer is required (this is ${process.version}). It uses node:sqlite and native TypeScript.`);
if (!existsSync(resolve(root, 'node_modules', 'hono'))) fail(`dependencies are not installed. Run "npm ci" in ${root} first.`);

if (!existsSync(resolve(root, 'web', 'dist', 'index.html'))) {
  process.stdout.write('humpty-dumpty: web/dist is missing, building the web app (once)...\n');
  const b = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (b.status !== 0) fail('the web build failed (see above).');
}

const host = process.env.HD_HOST || '127.0.0.1';
const free = (port) => new Promise((ok) => {
  const s = createServer();
  s.once('error', () => ok(false));
  s.listen(port, host, () => s.close(() => ok(true)));
});

let port = Number(process.env.PORT) || 0;
if (port) {
  if (!(await free(port))) fail(`port ${port} (from PORT) is already in use.`);
} else {
  for (let p = 8787; p < 8807 && !port; p++) if (await free(p)) port = p;
  if (!port) fail('no free port between 8787 and 8806. Set PORT.');
}

const dataDir = process.env.HD_DATA_DIR || resolve(process.cwd(), 'data');
const child = spawn(process.execPath, ['--experimental-sqlite', 'src/index.ts'], {
  cwd: resolve(root, 'server'), stdio: 'inherit', env: { ...process.env, PORT: String(port), HD_DATA_DIR: dataDir },
});
child.on('exit', (code, sig) => process.exit(code ?? (sig ? 1 : 0)));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));

const shown = host === '0.0.0.0' ? 'localhost' : host;
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 500));
  try {
    if ((await fetch(`http://${shown}:${port}/api/health`)).ok) {
      process.stdout.write(`\nHumpty & Dumpty is running: http://${shown}:${port}\nData: ${dataDir}\nCtrl+C to stop.\n`);
      break;
    }
  } catch { /* not up yet */ }
}
