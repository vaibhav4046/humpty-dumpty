#!/usr/bin/env node
// Finds employer job boards we do not scan yet, and writes them to data/boards.candidates.json FOR REVIEW.
// It never edits server/seed/boards.seed.json: look at the candidates, then copy the good ones across.
//
//   node scripts/discover-boards.mjs                 # harvest from the jobs already stored (data/humpty.db)
//   node scripts/discover-boards.mjs --hn            # also read the latest "Ask HN: Who is hiring?" thread (links only)
//   node scripts/discover-boards.mjs --verify        # one polite request per candidate; keep only boards that answer 200
//   options: --db <file>  --out <file>  --hn-limit <n>
//
// Sources, in order: URLs inside stored jobs (apply links and descriptions), then the HN thread (Firebase API, one
// comment per request at 1 request a second). Only links to the supported public job-board hosts are kept; no HN
// comment text or author is stored.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ingest = (f) => import(new URL(`../server/src/ingest/${f}`, import.meta.url).href);
const { detectAts } = await ingest('ats.ts');
const { harvestHn } = await ingest('hn.ts');
const { previewBoard } = await ingest('preview.ts');
const { Polite, realHttp } = await ingest('http.ts');

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const dbFile = resolve(opt('db', `${root}/data/humpty.db`));
const outFile = resolve(opt('out', `${root}/data/boards.candidates.json`));
const seedFile = `${root}/server/seed/boards.seed.json`;

const known = new Set();
if (existsSync(seedFile)) for (const b of JSON.parse(readFileSync(seedFile, 'utf8'))) known.add(`${b.provider}:${b.token}`.toLowerCase());

const found = new Map(); // id -> { provider, token, company, found }
const add = (d, company, via) => {
  const id = `${d.provider}:${d.token}`;
  if (!d.supported || known.has(id.toLowerCase()) || found.has(id.toLowerCase())) return;
  found.set(id.toLowerCase(), { provider: d.provider, token: d.token, company: company ?? '', found: via });
};

// 1) URLs already in the jobs table
if (existsSync(dbFile)) {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    for (const r of db.prepare('SELECT data FROM jobs').all()) {
      let job;
      try { job = JSON.parse(r.data); } catch { continue; }
      const text = `${job.url ?? ''} ${job.description ?? ''}`;
      for (const m of text.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)) { const d = detectAts(m[0]); if (d) add(d, m[0] === job.url ? job.company : '', 'jobs'); }
    }
    try { for (const b of db.prepare('SELECT id FROM boards').all()) known.add(String(b.id).toLowerCase()); } catch { /* older database without a registry */ }
  } finally { db.close(); }
} else {
  console.error(`no database at ${dbFile}, skipping the jobs-table source`);
}
console.error(`from stored jobs: ${found.size} new candidate board(s)`);

// 2) the latest "Who is hiring" thread
const polite = new Polite(realHttp);
if (flag('hn')) {
  const h = await harvestHn(polite, Number(opt('hn-limit', 400)));
  console.error(`HN thread ${h.thread.id ?? '(not found)'}: read ${h.comments} comments`);
  for (const d of h.boards) add(d, '', 'hn');
  console.error(`after HN: ${found.size} candidate board(s)`);
}

// 3) optional: keep only boards that really answer, and say how many roles they have
let out = [...found.values()];
if (flag('verify')) {
  const kept = [];
  for (const c of out) {
    const p = await previewBoard(polite, c.provider, c.token).catch(() => null);
    if (p && p.openRoles > 0) kept.push({ ...c, company: p.company, openRoles: p.openRoles, verifiedAt: new Date().toISOString().slice(0, 10) });
    else console.error(`  dropped ${c.provider}:${c.token} (did not answer 200 with jobs)`);
  }
  out = kept;
}
writeFileSync(outFile, `${JSON.stringify(out, null, 1)}\n`);
console.error(`wrote ${out.length} candidate(s) to ${outFile}${flag('verify') ? '' : ' (not verified: add --verify)'}`);
