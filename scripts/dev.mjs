// Cross-platform dev runner: server on :8787, Vite on :5173 (proxies /api). Ctrl+C stops both.
import { spawn } from 'node:child_process';

const run = (name, args, cwd) => {
  const p = spawn(process.execPath, args, { cwd, stdio: 'inherit' });
  p.on('exit', (code) => {
    console.log(`[dev] ${name} exited (${code})`);
    for (const c of children) c.kill();
    process.exit(code ?? 0);
  });
  return p;
};
const children = [
  run('server', ['--watch', '--experimental-sqlite', 'server/src/index.ts'], process.cwd()),
  run('web', ['node_modules/vite/bin/vite.js', 'web'], process.cwd()),
];
process.on('SIGINT', () => children.forEach((c) => c.kill()));
