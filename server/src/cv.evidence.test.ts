// CV import regressions from the audit (P2, B7, B8): nothing invented, nothing dropped, leadership captured, all roles read.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCv } from './cv.ts';

const NOW = new Date('2026-12-01');

const FRONTEND = `Marisol Quennell
Leeds, UK · marisol@example.com · +44 7700 900456
Senior frontend engineer who cares about the details.

EXPERIENCE
Senior Frontend Engineer, Plaster & Co        Mar 2020 – Present
- Built the checkout design system in TypeScript, React and CSS, with accessibility (WCAG) audits and Playwright end-to-end suites
- Led a team of four
- Mentored three junior engineers

Frontend Engineer, Northgate Retail           2016 - 2020
- Shipped a Next.js storefront and Node.js APIs

EDUCATION
BSc Computer Science, University of Leeds     2012 - 2015

SKILLS: Accessibility, Playwright, CSS, TypeScript, React, Storybook`;

const DATA = `Tobias Ferreira-Wade
Bristol
Data Engineer, Halden Analytics     Jan 2019 - Present
- Pipelines in Airflow and dbt on Snowflake, SQL and Python
- Managed 5 engineers and mentored three juniors`;

test('frontend CV: accessibility, Playwright and CSS are kept', () => {
  const s = parseCv(FRONTEND, NOW).patch.skills ?? [];
  for (const k of ['Accessibility', 'Playwright', 'CSS', 'TypeScript', 'React']) assert.ok(s.includes(k), `${k} in ${s}`);
});

test('nothing is invented: JavaScript, Product Design, Data Science, Testing, Data Engineering never appear unless written', () => {
  const s = parseCv(FRONTEND, NOW).patch.skills ?? [];
  for (const k of ['JavaScript', 'Product Design', 'Data Science', 'Testing', 'Data Engineering']) assert.ok(!s.includes(k), `${k} wrongly in ${s}`);
  const d = parseCv(DATA, NOW).patch.skills ?? [];
  for (const k of ['Airflow', 'dbt', 'Snowflake', 'SQL', 'Python']) assert.ok(d.includes(k), `${k} in ${d}`);
  for (const k of ['Data Science', 'Data Engineering', 'JavaScript', 'Product Design']) assert.ok(!d.includes(k), `${k} wrongly in ${d}`);
});

test('every skill in the result is literally present in the text (or a listed alias of one)', () => {
  const lower = FRONTEND.toLowerCase();
  const { patch } = parseCv(FRONTEND, NOW);
  const evidence: Record<string, string[]> = { Leadership: ['led a team'], Mentoring: ['mentored'], 'Design Systems': ['design system'], React: ['react', 'next.js'], 'Node.js': ['node.js'] };
  for (const s of patch.skills ?? []) {
    const needles = evidence[s] ?? [s.toLowerCase()];
    assert.ok(needles.some((n) => lower.includes(n)), `${s} has no evidence in the CV`);
  }
});

test('a term only listed in the skills section is kept literally, not translated', () => {
  assert.ok((parseCv(FRONTEND, NOW).patch.skills ?? []).includes('Storybook'));
});

test('all roles are captured, not just the first', () => {
  const { patch } = parseCv(FRONTEND, NOW);
  assert.equal(patch.experience?.length, 2, JSON.stringify(patch.experience));
  assert.deepEqual(patch.experience?.map((e) => e.title), ['Senior Frontend Engineer', 'Frontend Engineer']);
  assert.deepEqual(patch.experience?.map((e) => e.company), ['Plaster & Co', 'Northgate Retail']);
  assert.equal(patch.currentTitle, 'Senior Frontend Engineer');
});

test('education is extracted, and study years do not count as work experience', () => {
  const { patch } = parseCv(FRONTEND, NOW);
  assert.ok(patch.education?.some((e) => /BSc Computer Science/.test(e) && /Leeds/.test(e)), JSON.stringify(patch.education));
  assert.equal(patch.yearsExperience, 10, 'jobs 2016-2026, not the 2012-2015 degree');
});

test('leadership evidence becomes data: team led, people mentored, and the quotes that prove it', () => {
  const { patch, found } = parseCv(FRONTEND, NOW);
  assert.equal(patch.leadsPeople, 4);
  assert.equal(patch.mentorsPeople, 3);
  assert.ok(patch.skills?.includes('Leadership') && patch.skills.includes('Mentoring'));
  assert.ok(patch.leadershipEvidence?.some((e) => /Led a team of four/i.test(e)));
  assert.ok(found.some((f) => /Leadership/.test(f.field) && /4/.test(f.value)), JSON.stringify(found));
  const d = parseCv(DATA, NOW).patch;
  assert.equal(d.leadsPeople, 5, '"Managed 5 engineers"');
  assert.equal(d.mentorsPeople, 3, '"mentored three juniors"');
});

test('no leadership data when the CV does not say it', () => {
  const p = parseCv('Data Engineer, Acme   2019 - 2024\nBuilt pipelines in Python and SQL', NOW).patch;
  assert.equal(p.leadsPeople, undefined);
  assert.equal(p.mentorsPeople, undefined);
  assert.ok(!(p.skills ?? []).includes('Leadership'));
});

test('the preview says what it ignored', () => {
  const r = parseCv(FRONTEND, NOW);
  assert.ok(r.ignored.some((l) => /contact details/i.test(l)), r.ignored.join(' | '));
  assert.ok(r.ignored.some((l) => /pay.*goals.*dealbreakers|never (?:read|taken|guessed)/i.test(l)));
  assert.ok(!/marisol@|7700/.test(JSON.stringify(r)));
});

test('widened vocabulary: a few dozen modern skills are recognised by name and alias', async () => {
  const { extractSkills } = await import('./skills.ts');
  const text = 'a11y, Airflow, dbt, Kubernetes, Terraform, GraphQL, Playwright, CSS, Tailwind, Next.js, Vite, Storybook, Redux, Prisma, gRPC, Elasticsearch, RabbitMQ, Ansible, Datadog, Figma, Cypress, Jest, Spark, Databricks, Flask, FastAPI, Tableau, Power BI, Selenium, Webpack, Git, Linux, Bash';
  const got = new Set(extractSkills(text));
  for (const k of ['Accessibility', 'Airflow', 'dbt', 'Kubernetes', 'Terraform', 'GraphQL', 'Playwright', 'CSS']) assert.ok(got.has(k), k);
  assert.ok(got.size >= 20, `only ${got.size}: ${[...got]}`);
});

test('"Node.js" no longer implies JavaScript, and short aliases need a clean boundary', async () => {
  const { extractSkills } = await import('./skills.ts');
  assert.ok(!extractSkills('Built APIs on Node.js and Next.js').includes('JavaScript'));
  assert.ok(extractSkills('I write JavaScript daily').includes('JavaScript'));
  assert.ok(extractSkills('mostly js and ts').includes('JavaScript'));
});

test('CV API returns what was ignored and still never stores the pasted text', async () => {
  process.env.HD_LLM = 'off';
  const { createApp } = await import('./app.ts');
  const { openDb } = await import('./db.ts');
  const { seedDatabase } = await import('./seed.ts');
  const db = openDb(':memory:');
  seedDatabase(db);
  const app = createApp(db);
  let cookie = '';
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => null) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  await call('POST', '/api/auth/signup', { email: 'cvev@example.com', name: 'Cv Ev', password: 'correct horse', role: 'candidate' });
  const prev = await call('POST', '/api/humpty/cv', { text: FRONTEND, apply: false });
  assert.equal(prev.status, 200);
  assert.ok(Array.isArray(prev.body.ignored) && prev.body.ignored.length > 0);
  const done = await call('POST', '/api/humpty/cv', { text: FRONTEND, apply: true });
  const p = done.body.profile;
  assert.equal(p.leadsPeople, 4);
  assert.equal(p.experience.length, 2);
  const stored = JSON.stringify((await call('GET', '/api/humpty/profile')).body.profile);
  assert.ok(!stored.includes('design system in TypeScript'), 'pasted bullet text is not stored');
  assert.ok(!stored.includes('marisol@'));
});
