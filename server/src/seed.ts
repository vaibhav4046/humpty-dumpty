import type { CandidateProfile, Job, RemotePref, Seniority } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { nowIso } from './db.ts';
import { demoMode } from './config.ts';
import { hash32 } from './text.ts';

// All companies and people below are FICTIONAL demo data (nursery-rhyme themed). Nothing here is real.

type JobRow = [title: string, company: string, sen: Seniority, skills: string[], loc: string, remote: RemotePref, min: number, max: number, cur: string, blurb: string];

const JOBS: JobRow[] = [
  ['Senior Backend Engineer', 'Cobblestone Bank', 'senior', ['Go', 'PostgreSQL', 'Kafka', 'Distributed Systems', 'Fintech'], 'London', 'hybrid', 130000, 180000, 'GBP', 'Build the ledger that moves money for challenger-bank customers. Strong ownership of correctness and latency.'],
  ['Staff Engineer, Data Platform', 'Wall & Wren', 'staff', ['Data Engineering', 'Python', 'Kafka', 'Snowflake', 'Distributed Systems'], 'London', 'hybrid', 160000, 210000, 'GBP', 'Own the data platform serving 40M users. Set technical direction across three teams.'],
  ['Founding Engineer', 'Crumb AI', 'senior', ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'LLMs / GenAI', 'Startups'], 'Remote (Europe)', 'remote', 100000, 150000, 'EUR', 'Employee #3 at a seed-stage AI note-taking startup. Ship product end to end, talk to users weekly.'],
  ['Head of Engineering', 'Huma Health', 'lead', ['Leadership', 'System Design', 'Healthtech', 'AWS', 'Hiring'], 'London', 'hybrid', 160000, 220000, 'GBP', 'Series B healthtech scaling from 20 to 60 engineers. Build the management layer and the delivery rhythm.'],
  ['Principal Engineer, Payments Infrastructure', 'Eggshell Pay', 'lead', ['Distributed Systems', 'Go', 'Fintech', 'Security', 'System Design'], 'Remote (US)', 'remote', 320000, 400000, 'USD', 'Design the payment rails that never drop a transaction. Deep reliability work.'],
  ['Engineering Lead, AI Safety', 'Kingsmen Labs', 'lead', ['Python', 'Machine Learning', 'LLMs / GenAI', 'Leadership', 'Security'], 'San Francisco', 'onsite', 300000, 380000, 'USD', 'Lead the red-teaming and evaluation team for frontier models.'],
  ['Staff Engineer, Frontend Platform', 'Horse & Cart', 'staff', ['TypeScript', 'React', 'Performance', 'System Design', 'Mentoring'], 'Remote (US)', 'remote', 280000, 350000, 'USD', 'Own the design system and build tooling used by 200 product engineers.'],
  ['Senior Frontend Engineer', 'Plaster & Co', 'senior', ['TypeScript', 'React', 'GraphQL', 'Testing', 'Performance'], 'Manchester', 'hybrid', 80000, 110000, 'GBP', 'Craft accessible, fast interfaces for a B2B collaboration tool.'],
  ['Full-Stack Engineer', 'Sunnyside Studio', 'mid', ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker'], 'Remote (UK)', 'remote', 60000, 85000, 'GBP', 'Small product team, big surface area. You will ship features weekly.'],
  ['Machine Learning Engineer', 'Four-Score Vision', 'senior', ['Python', 'Machine Learning', 'Computer Vision', 'MLOps', 'AWS'], 'Berlin', 'hybrid', 95000, 130000, 'EUR', 'Take computer-vision models from notebook to production inference at scale.'],
  ['Applied AI Engineer', 'Crumb AI', 'mid', ['Python', 'LLMs / GenAI', 'TypeScript', 'NLP', 'Startups'], 'Remote (Europe)', 'remote', 85000, 120000, 'EUR', 'Build retrieval, agents and evals for an AI note-taking product.'],
  ['Data Scientist, Growth', 'Meadow Mobile', 'mid', ['Data Science', 'Python', 'SQL', 'Growth', 'Machine Learning'], 'Amsterdam', 'hybrid', 70000, 95000, 'EUR', 'Experimentation and lifecycle modelling for a consumer subscription app.'],
  ['Platform Engineer', 'Tuffet Cloud', 'senior', ['Kubernetes', 'Terraform', 'AWS', 'Observability', 'CI/CD'], 'Dublin', 'hybrid', 90000, 125000, 'EUR', 'Run the paved road for 150 engineers: clusters, pipelines, golden paths.'],
  ['Site Reliability Engineer', 'Spider Web Security', 'senior', ['Observability', 'Kubernetes', 'Go', 'Security', 'Distributed Systems'], 'Remote (EMEA)', 'remote', 95000, 130000, 'EUR', 'Keep a security-critical product up and measurably fast.'],
  ['DevOps Engineer', 'Bobbin & Thread', 'mid', ['Docker', 'CI/CD', 'AWS', 'Terraform', 'Python'], 'Bristol', 'hybrid', 55000, 75000, 'GBP', 'Own deployment, monitoring and cost for a retail-tech platform.'],
  ['iOS Engineer', 'Pocketful of Rye', 'senior', ['iOS', 'Swift', 'Performance', 'Testing', 'Open Source'], 'London', 'hybrid', 95000, 130000, 'GBP', 'A calm, beautifully made consumer wellness app with 2M monthly users.'],
  ['Android Engineer', 'Pocketful of Rye', 'mid', ['Android', 'Kotlin', 'Testing', 'Performance'], 'London', 'hybrid', 75000, 100000, 'GBP', 'Jetpack Compose, tiny team, big impact.'],
  ['Rust Systems Engineer', 'Anvil Datastore', 'senior', ['Rust', 'Distributed Systems', 'Performance', 'Open Source', 'C++'], 'Remote (Global)', 'remote', 150000, 210000, 'USD', 'Storage-engine internals for an open-source database company.'],
  ['Security Engineer', 'Spider Web Security', 'senior', ['Security', 'Python', 'AWS', 'Observability', 'Testing'], 'Remote (UK)', 'remote', 90000, 125000, 'GBP', 'Threat model, harden and monitor a multi-tenant SaaS.'],
  ['Product Manager, Core', 'Wall & Wren', 'senior', ['Product Management', 'Product Strategy', 'User Research', 'Communication', 'SQL'], 'London', 'hybrid', 105000, 145000, 'GBP', 'Own the roadmap for the product 3M people use daily.'],
  ['Group Product Manager', 'Eggshell Pay', 'lead', ['Product Management', 'Leadership', 'Fintech', 'Product Strategy', 'Mentoring'], 'New York', 'hybrid', 220000, 290000, 'USD', 'Lead four PMs across payments products.'],
  ['Associate Product Manager', 'Meadow Mobile', 'junior', ['Product Management', 'User Research', 'SQL', 'Communication'], 'Amsterdam', 'hybrid', 48000, 62000, 'EUR', 'Rotational program for first-time PMs.'],
  ['Senior Product Designer', 'Sunnyside Studio', 'senior', ['Product Design', 'User Research', 'Brand Design', 'Communication', 'Open Source'], 'Remote (Europe)', 'remote', 75000, 105000, 'EUR', 'Shape the whole product experience from first sketch to polished pixels.'],
  ['Design Systems Lead', 'Horse & Cart', 'lead', ['Product Design', 'Leadership', 'TypeScript', 'Mentoring', 'Performance'], 'Remote (US)', 'remote', 230000, 290000, 'USD', 'Own the design language and its code.'],
  ['UX Researcher', 'Huma Health', 'mid', ['User Research', 'Product Design', 'Healthtech', 'Communication'], 'London', 'hybrid', 65000, 85000, 'GBP', 'Research with clinicians and patients.'],
  ['Growth Marketing Manager', 'Meadow Mobile', 'mid', ['Growth', 'Marketing', 'SEO', 'Sales Ops'], 'Barcelona', 'hybrid', 52000, 72000, 'EUR', 'Own acquisition and lifecycle across paid, organic and referral.'],
  ['Head of Marketing', 'Crumb AI', 'lead', ['Marketing', 'Growth', 'SEO', 'Leadership', 'Startups'], 'Remote (Europe)', 'remote', 110000, 150000, 'EUR', 'Build the marketing function from zero.'],
  ['Account Executive, Mid-Market', 'Wall & Wren', 'mid', ['Sales', 'Enterprise Sales', 'Sales Ops', 'Communication'], 'London', 'hybrid', 70000, 95000, 'GBP', 'Own a full-cycle quota of $900k with strong OTE.'],
  ['Enterprise Account Executive', 'Tuffet Cloud', 'senior', ['Enterprise Sales', 'Sales', 'Leadership', 'Fintech'], 'New York', 'hybrid', 160000, 240000, 'USD', 'Land and expand six-figure deals with infrastructure buyers.'],
  ['Customer Success Manager', 'Plaster & Co', 'mid', ['Customer Success', 'Communication', 'Sales Ops'], 'Remote (UK)', 'remote', 48000, 65000, 'GBP', 'Be the trusted advisor for 30 B2B accounts.'],
  ['Operations Lead', 'Bobbin & Thread', 'senior', ['Operations', 'Leadership', 'SQL', 'Finance'], 'Bristol', 'onsite', 70000, 95000, 'GBP', 'Fix the process, then scale it.'],
  ['Chief of Staff', 'Kingsmen Labs', 'senior', ['Operations', 'Communication', 'Finance', 'Startups', 'Leadership'], 'San Francisco', 'onsite', 170000, 230000, 'USD', 'Right hand to the CEO of a fast-growing lab.'],
  ['FP&A Manager', 'Cobblestone Bank', 'senior', ['Finance', 'SQL', 'Communication', 'Fintech'], 'London', 'hybrid', 85000, 115000, 'GBP', 'Planning and forecasting for a regulated bank.'],
  ['Technical Recruiter', 'Sunnyside Studio', 'mid', ['People / Recruiting', 'Communication', 'Startups'], 'Remote (UK)', 'remote', 50000, 70000, 'GBP', 'Hire the next twenty engineers.'],
  ['Data Engineer', 'Four-Score Vision', 'mid', ['Data Engineering', 'Python', 'SQL', 'AWS', 'Snowflake'], 'Berlin', 'hybrid', 70000, 95000, 'EUR', 'Pipelines for training data at petabyte scale.'],
  ['Analytics Engineer', 'Plaster & Co', 'mid', ['SQL', 'Data Engineering', 'Snowflake', 'Communication'], 'Remote (UK)', 'remote', 60000, 80000, 'GBP', 'Own the semantic layer used by every team.'],
  ['QA Automation Engineer', 'Tuffet Cloud', 'mid', ['Testing', 'TypeScript', 'CI/CD', 'Performance'], 'Dublin', 'hybrid', 55000, 75000, 'EUR', 'Build a reliable end-to-end test fleet.'],
  ['Climate Software Engineer', 'Greenwall Energy', 'senior', ['Python', 'Climate', 'Data Engineering', 'PostgreSQL', 'Startups'], 'Edinburgh', 'hybrid', 75000, 105000, 'GBP', 'Software for a grid-balancing battery network.'],
  ['Junior Software Engineer', 'Sunnyside Studio', 'junior', ['TypeScript', 'React', 'Node.js', 'Testing'], 'Remote (UK)', 'remote', 38000, 50000, 'GBP', 'Learn fast with a mentor from day one.'],
  ['Graduate Data Analyst', 'Meadow Mobile', 'junior', ['SQL', 'Python', 'Data Science', 'Communication'], 'Amsterdam', 'hybrid', 36000, 46000, 'EUR', 'Dashboards, experiments and a lot of coffee.'],
  ['Engineering Manager, Platform', 'Horse & Cart', 'lead', ['Leadership', 'Kubernetes', 'AWS', 'Mentoring', 'Hiring'], 'Remote (US)', 'remote', 260000, 330000, 'USD', 'Manage the team that runs the paved road.'],
  ['Backend Engineer, Python', 'Wall & Wren', 'mid', ['Python', 'Django', 'PostgreSQL', 'Docker', 'REST APIs'], 'Leeds', 'hybrid', 58000, 78000, 'GBP', 'Ship customer-facing APIs with a friendly team.'],
  ['Senior Ruby Engineer', 'Bobbin & Thread', 'senior', ['Ruby', 'PostgreSQL', 'REST APIs', 'Testing', 'Performance'], 'Remote (UK)', 'remote', 80000, 105000, 'GBP', 'A long-lived Rails monolith that you will love and improve.'],
  ['Senior Java Engineer', 'Cobblestone Bank', 'senior', ['Java', 'Kafka', 'PostgreSQL', 'Distributed Systems', 'Fintech'], 'Edinburgh', 'hybrid', 85000, 115000, 'GBP', 'Core banking services on the JVM.'],
  ['Developer Advocate', 'Anvil Datastore', 'mid', ['Communication', 'Open Source', 'Rust', 'Mentoring'], 'Remote (Global)', 'remote', 90000, 130000, 'USD', 'Write, speak, build demos, grow a community.'],
  ['Staff ML Engineer, LLM Infra', 'Kingsmen Labs', 'staff', ['Machine Learning', 'LLMs / GenAI', 'Distributed Systems', 'Python', 'Performance'], 'San Francisco', 'hybrid', 320000, 420000, 'USD', 'Serve and fine-tune large models efficiently.'],
  ['Mobile Engineer, React Native', 'Meadow Mobile', 'mid', ['React Native', 'TypeScript', 'React', 'Testing'], 'Barcelona', 'hybrid', 55000, 75000, 'EUR', 'One codebase, two stores, millions of users.'],
  ['Elixir Engineer', 'Spider Web Security', 'senior', ['Elixir', 'Distributed Systems', 'PostgreSQL', 'Observability'], 'Remote (EMEA)', 'remote', 95000, 125000, 'EUR', 'Real-time systems on the BEAM.'],
];

export function seedJobs(): Job[] {
  return JOBS.map((r, i) => ({
    id: `seed_job_${String(i + 1).padStart(3, '0')}`,
    title: r[0],
    company: r[1],
    seniority: r[2],
    skills: r[3],
    location: r[4],
    remote: r[5],
    salaryMin: r[6],
    salaryMax: r[7],
    currency: r[8],
    description: `${r[9]} Must-haves: ${r[3].slice(0, 3).join(', ')}. Nice-to-haves: ${r[3].slice(3).join(', ') || 'curiosity'}.`,
    source: 'seed',
    url: '',
    postedAt: new Date(Date.UTC(2026, 10, 1 + (i % 28))).toISOString(),
  }));
}

const FIRST = ['Amara', 'Bilal', 'Chidi', 'Dara', 'Elif', 'Farah', 'Gus', 'Hana', 'Ibrahim', 'Jun', 'Kofi', 'Lena', 'Mateo', 'Noor', 'Omar', 'Priya', 'Quinn', 'Rosa', 'Sven', 'Tariq', 'Uma', 'Vik', 'Wren', 'Xin', 'Yara', 'Zane', 'Anya', 'Ben', 'Cleo', 'Dev', 'Esme', 'Finn', 'Gita', 'Hugo', 'Isla', 'Jonas', 'Kira', 'Luca', 'Mei', 'Nico'];
// 96 distinct surnames (one per demo candidate) so no two fictional people share a full name or a surname.
const LAST = ['Okafor', 'Haddad', 'Lindqvist', 'Patel', 'Nakamura', 'Reyes', 'Brennan', 'Osei', 'Kowalski', 'Sharma', 'Moreau', 'Alvarez', 'Chen', 'Fischer', 'Ndlovu', 'Rossi', 'Tanaka', 'Walsh', 'Yilmaz', 'Zhou', 'Hartley', 'Mbeki', 'Costa', 'Novak',
  'Abara', 'Bergstrom', 'Castellano', 'Dumont', 'Eriksen', 'Fontaine', 'Gallagher', 'Hosseini', 'Iyer', 'Jovanovic', 'Karimi', 'Lombardi', 'Mwangi', 'Nilsson', 'Oyelaran', 'Petrov', 'Quesada', 'Rahman', 'Sandoval', 'Thorsen', 'Underhill', 'Vasquez', 'Whitfield', 'Xavier',
  'Yamamoto', 'Zielinski', 'Adeyemi', 'Baptiste', 'Cavalcanti', 'Dlamini', 'Echeverria', 'Farouk', 'Grabowski', 'Hakimi', 'Ivanova', 'Jansen', 'Khoury', 'Laurent', 'Mahlangu', 'Nwosu', 'Ortega', 'Pellegrini', 'Qureshi', 'Rasmussen', 'Salazar', 'Takahashi', 'Ulloa', 'Verhoeven',
  'Wojcik', 'Yadav', 'Zamora', 'Ashworth', 'Bianchi', 'Carvalho', 'Dragomir', 'Eze', 'Fitzgerald', 'Gunnarsson', 'Hamidi', 'Ismail', 'Johansson', 'Kamau', 'Lefebvre', 'Mazur', 'Nikolaidis', 'Ostrowski', 'Pretorius', 'Quintero', 'Rinaldi', 'Svensson', 'Tran', 'Valdez'];
const CITIES: Array<[string, RemotePref[]]> = [['London', ['hybrid', 'remote', 'any']], ['Manchester', ['hybrid', 'remote']], ['Berlin', ['hybrid', 'remote']], ['Amsterdam', ['hybrid', 'any']], ['New York', ['hybrid', 'onsite']], ['San Francisco', ['hybrid', 'onsite']], ['Dublin', ['hybrid', 'remote']], ['Edinburgh', ['hybrid', 'remote']], ['Barcelona', ['hybrid', 'remote']], ['Bristol', ['hybrid']]];
const COMPANIES = ['Pied Piper Pay', 'Tom Thumb Tech', 'Jack Horner Analytics', 'Lavender Labs', 'Baa Baa Black Sheep Co', 'Miss Muffet Security', 'Old Mother Hubbard Data', 'Bo Peep Mobile', 'Georgie Porgie Growth', 'Little Boy Blue Cloud'];

interface Arch {
  title: string;
  skills: string[];
  extra: string[];
  industries: string[];
  goals: string[];
}

const ARCHS: Arch[] = [
  { title: 'Backend Engineer', skills: ['Go', 'PostgreSQL', 'Kafka', 'Distributed Systems'], extra: ['Docker', 'AWS', 'REST APIs', 'Observability'], industries: ['Fintech'], goals: ['own a critical system', 'work on hard scaling problems'] },
  { title: 'Backend Engineer', skills: ['Python', 'Django', 'PostgreSQL', 'REST APIs'], extra: ['Docker', 'AWS', 'Redis', 'Testing'], industries: ['Healthtech'], goals: ['mentor juniors', 'better work-life balance'] },
  { title: 'Frontend Engineer', skills: ['TypeScript', 'React', 'Performance', 'Testing'], extra: ['GraphQL', 'Node.js', 'Product Design'], industries: ['Developer tools'], goals: ['craft excellent UX', 'design systems'] },
  { title: 'Full-Stack Engineer', skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL'], extra: ['Docker', 'AWS', 'Startups', 'LLMs / GenAI'], industries: ['SaaS'], goals: ['join an early-stage startup', 'ship product end to end'] },
  { title: 'Data Engineer', skills: ['Python', 'SQL', 'Data Engineering', 'Snowflake'], extra: ['Kafka', 'AWS', 'Terraform'], industries: ['Data'], goals: ['own the platform', 'move to a product company'] },
  { title: 'Machine Learning Engineer', skills: ['Python', 'Machine Learning', 'MLOps', 'LLMs / GenAI'], extra: ['AWS', 'Docker', 'NLP', 'Computer Vision'], industries: ['AI'], goals: ['ship models to production', 'work on LLM applications'] },
  { title: 'Platform Engineer', skills: ['Kubernetes', 'Terraform', 'AWS', 'CI/CD'], extra: ['Observability', 'Go', 'Security'], industries: ['Infrastructure'], goals: ['build the paved road', 'lead a platform team'] },
  { title: 'Mobile Engineer', skills: ['iOS', 'Swift', 'Testing', 'Performance'], extra: ['Android', 'Kotlin', 'React Native'], industries: ['Consumer'], goals: ['delight users', 'small team, big impact'] },
  { title: 'Product Manager', skills: ['Product Management', 'Product Strategy', 'User Research', 'SQL'], extra: ['Communication', 'Growth', 'Fintech'], industries: ['SaaS'], goals: ['own a product area', 'move into leadership'] },
  { title: 'Product Designer', skills: ['Product Design', 'User Research', 'Brand Design', 'Communication'], extra: ['Open Source', 'Healthtech'], industries: ['Consumer'], goals: ['shape product end to end', 'design systems'] },
  { title: 'Growth Marketer', skills: ['Growth', 'Marketing', 'SEO', 'Sales Ops'], extra: ['Data Science', 'SQL', 'Communication'], industries: ['Consumer'], goals: ['build a growth function', 'join a Series A'] },
  { title: 'Account Executive', skills: ['Sales', 'Enterprise Sales', 'Communication', 'Sales Ops'], extra: ['Fintech', 'Leadership'], industries: ['SaaS'], goals: ['bigger quota', 'move into sales leadership'] },
  { title: 'Security Engineer', skills: ['Security', 'Python', 'AWS', 'Observability'], extra: ['Go', 'Testing', 'Kubernetes'], industries: ['Security'], goals: ['threat modelling at scale', 'lead appsec'] },
  { title: 'Operations Manager', skills: ['Operations', 'Finance', 'SQL', 'Leadership'], extra: ['Communication', 'Startups'], industries: ['Operations'], goals: ['chief-of-staff track', 'scale operations'] },
];

const SENIOR_BY_IDX: Seniority[] = ['junior', 'mid', 'mid', 'senior', 'senior', 'senior', 'staff', 'lead'];
const YEARS: Record<Seniority, number> = { junior: 1, mid: 4, senior: 7, staff: 11, lead: 14 };
const SAL: Record<Seniority, [number, number]> = { junior: [38000, 52000], mid: [58000, 82000], senior: [85000, 125000], staff: [120000, 165000], lead: [140000, 200000] };

export interface SeedCandidate {
  id: string;
  name: string;
  profile: CandidateProfile;
}

export function seedCandidates(count = 96): SeedCandidate[] {
  const out: SeedCandidate[] = [];
  for (let i = 0; i < count; i++) {
    const h = hash32(`cand${i}`);
    const arch = ARCHS[h % ARCHS.length];
    const sen = SENIOR_BY_IDX[(h >>> 3) % SENIOR_BY_IDX.length];
    const [city, remotes] = CITIES[(h >>> 5) % CITIES.length];
    const remotePref = remotes[(h >>> 9) % remotes.length];
    const first = FIRST[(i * 7 + (h >>> 11)) % FIRST.length];
    const last = LAST[i % LAST.length];
    const years = Math.max(0, YEARS[sen] + ((h >>> 19) % 4) - 1);
    const company = COMPANIES[(h >>> 21) % COMPANIES.length];
    const extraN = (h >>> 24) % (arch.extra.length + 1);
    const skills = [...arch.skills, ...arch.extra.slice(0, extraN)];
    if (sen === 'lead' || sen === 'staff') skills.push('Leadership', 'Mentoring');
    const [lo, hi] = SAL[sen];
    const openness = ['active', 'active', 'passive', 'passive', 'passive', 'not_looking'][(h >>> 27) % 6] as CandidateProfile['openness'];
    const title = `${sen === 'lead' ? 'Lead' : sen === 'staff' ? 'Staff' : sen === 'senior' ? 'Senior' : sen === 'junior' ? 'Junior' : ''} ${arch.title}`.trim();
    const profile: CandidateProfile = {
      headline: `${title} at ${company}`,
      summary: `${years} years as a ${title.toLowerCase()}. Strongest in ${skills.slice(0, 3).join(', ')}. Looking to ${arch.goals[0]}.`,
      currentTitle: title,
      currentCompany: company,
      yearsExperience: years,
      seniority: sen,
      skills: [...new Set(skills)],
      industries: arch.industries,
      location: city,
      remotePref,
      salaryMin: lo + (h % 7) * 1000,
      salaryMax: hi + (h % 9) * 1000,
      currency: city === 'New York' || city === 'San Francisco' ? 'USD' : city === 'Berlin' || city === 'Amsterdam' || city === 'Barcelona' || city === 'Dublin' ? 'EUR' : 'GBP',
      goals: arch.goals,
      dealbreakers: (h >>> 8) % 3 === 0 ? ['no on-call rota'] : [],
      openness,
      completeness: 1,
    };
    if (profile.currency === 'USD') {
      profile.salaryMin = Math.round((profile.salaryMin ?? 0) * 1.5);
      profile.salaryMax = Math.round((profile.salaryMax ?? 0) * 1.5);
    }
    out.push({ id: `seed_cand_${String(i + 1).padStart(3, '0')}`, name: `${first} ${last}`, profile });
  }
  return out;
}

/** idempotent. With demo data off (HD_DEMO_DATA) nothing fictional is added; rows from earlier runs stay but are hidden by the repo layer. */
export function seedDatabase(db: Db): { jobs: number; candidates: number } {
  const now = nowIso();
  let jobs = 0;
  let candidates = 0;
  if (!demoMode()) return { jobs, candidates };
  db.tx(() => {
    for (const j of seedJobs()) {
      if (db.get('SELECT 1 FROM jobs WHERE id = ?', j.id)) continue;
      db.run('INSERT INTO jobs (id, source, data, created_at) VALUES (?, ?, ?, ?)', j.id, 'seed', JSON.stringify(j), now);
      jobs++;
    }
    for (const c of seedCandidates()) {
      if (db.get('SELECT 1 FROM candidates WHERE id = ?', c.id)) {
        db.run("UPDATE candidates SET name = ? WHERE id = ? AND source = 'seed' AND name <> ?", c.name, c.id, c.name);
        continue;
      }
      db.run(
        'INSERT INTO candidates (id, user_id, name, email, source, network_opt_in, profile, updated_at) VALUES (?, NULL, ?, ?, ?, 1, ?, ?)',
        c.id, c.name, null, 'seed', JSON.stringify(c.profile), now,
      );
      candidates++;
    }
  });
  return { jobs, candidates };
}
