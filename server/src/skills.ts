import type { RemotePref, Seniority } from '../../shared/types.ts';

/** canonical skill -> aliases (lowercase). Small hand-curated taxonomy; extend freely. */
const TAXONOMY: Record<string, string[]> = {
  TypeScript: ['typescript', 'ts'],
  JavaScript: ['javascript', 'js', 'ecmascript'],
  Python: ['python', 'py'],
  Go: ['golang', 'go lang', 'go'],
  Rust: ['rust'],
  Java: ['java'],
  Kotlin: ['kotlin'],
  Swift: ['swift'],
  'C++': ['c++', 'cpp'],
  'C#': ['c#', 'csharp', '.net', 'dotnet'],
  Ruby: ['ruby', 'rails', 'ruby on rails'],
  PHP: ['php', 'laravel'],
  Scala: ['scala'],
  Elixir: ['elixir', 'phoenix'],
  React: ['react', 'reactjs', 'react.js', 'next.js', 'nextjs'],
  'Next.js': ['next.js', 'nextjs'],
  Vue: ['vue', 'vuejs', 'nuxt'],
  Angular: ['angular'],
  Svelte: ['svelte', 'sveltekit'],
  Redux: ['redux'],
  HTML: ['html', 'html5'],
  CSS: ['css', 'css3', 'scss', 'sass', 'tailwind', 'tailwindcss', 'css modules'],
  Accessibility: ['accessibility', 'a11y', 'wcag', 'screen reader', 'screen readers'],
  Storybook: ['storybook'],
  Vite: ['vite'],
  Webpack: ['webpack'],
  'Node.js': ['node', 'nodejs', 'node.js', 'express'],
  Django: ['django', 'fastapi', 'flask'],
  FastAPI: ['fastapi'],
  Flask: ['flask'],
  GraphQL: ['graphql'],
  gRPC: ['grpc'],
  Prisma: ['prisma'],
  'REST APIs': ['rest', 'restful', 'rest api', 'rest apis', 'api design'],
  PostgreSQL: ['postgres', 'postgresql', 'psql'],
  MySQL: ['mysql', 'mariadb'],
  MongoDB: ['mongodb', 'mongo'],
  Redis: ['redis'],
  Elasticsearch: ['elasticsearch', 'elastic search', 'opensearch'],
  Kafka: ['kafka', 'event streaming'],
  RabbitMQ: ['rabbitmq'],
  SQL: ['sql', 'databases', 'database'],
  'Data Engineering': ['data engineering', 'etl', 'airflow', 'dbt', 'spark', 'data pipelines', 'data pipeline'],
  Airflow: ['airflow'],
  dbt: ['dbt'],
  Spark: ['spark', 'pyspark', 'apache spark'],
  Databricks: ['databricks'],
  Snowflake: ['snowflake', 'bigquery', 'redshift', 'data warehouse'],
  BigQuery: ['bigquery'],
  Redshift: ['redshift'],
  Tableau: ['tableau'],
  'Power BI': ['power bi', 'powerbi'],
  AWS: ['aws', 'amazon web services', 'lambda', 's3', 'ec2'],
  GCP: ['gcp', 'google cloud'],
  Azure: ['azure'],
  Kubernetes: ['kubernetes', 'k8s', 'helm'],
  Docker: ['docker', 'containers', 'containerisation', 'containerization'],
  Terraform: ['terraform', 'infrastructure as code', 'iac', 'pulumi'],
  Ansible: ['ansible'],
  'CI/CD': ['ci/cd', 'cicd', 'github actions', 'jenkins', 'gitlab ci', 'continuous integration'],
  Git: ['git'],
  Linux: ['linux'],
  Bash: ['bash', 'shell scripting'],
  'Distributed Systems': ['distributed systems', 'distributed', 'microservices', 'scalability', 'scaling'],
  'System Design': ['system design', 'architecture', 'software architecture'],
  Observability: ['observability', 'monitoring', 'prometheus', 'grafana', 'datadog', 'sre'],
  Datadog: ['datadog'],
  Grafana: ['grafana'],
  Prometheus: ['prometheus'],
  Security: ['security', 'appsec', 'infosec', 'cybersecurity', 'pentest', 'penetration testing'],
  'Machine Learning': ['machine learning', 'ml', 'deep learning', 'pytorch', 'tensorflow', 'scikit-learn', 'sklearn'],
  PyTorch: ['pytorch'],
  TensorFlow: ['tensorflow'],
  'LLMs / GenAI': ['llm', 'llms', 'genai', 'generative ai', 'rag', 'prompt engineering', 'langchain', 'openai', 'agents'],
  'Data Science': ['data science', 'statistics', 'pandas', 'numpy', 'analytics'],
  Pandas: ['pandas'],
  NumPy: ['numpy'],
  MLOps: ['mlops', 'model serving', 'feature store'],
  'Computer Vision': ['computer vision', 'opencv', 'image recognition'],
  NLP: ['nlp', 'natural language processing'],
  iOS: ['ios', 'swiftui', 'uikit'],
  Android: ['android', 'jetpack compose'],
  'React Native': ['react native', 'flutter', 'mobile development', 'mobile'],
  Flutter: ['flutter'],
  'Product Management': ['product management', 'product manager', 'roadmap', 'roadmapping', 'prioritisation', 'prioritization'],
  'Product Strategy': ['product strategy', 'go-to-market', 'gtm', 'positioning'],
  'User Research': ['user research', 'ux research', 'customer interviews', 'usability testing'],
  'Product Design': ['product design', 'ux design', 'ui design', 'figma', 'design systems', 'interaction design'],
  Figma: ['figma'],
  'Design Systems': ['design system', 'design systems'],
  'Brand Design': ['brand design', 'branding', 'visual design', 'illustration'],
  Marketing: ['marketing', 'growth marketing', 'demand generation', 'demand gen', 'lifecycle marketing'],
  SEO: ['seo', 'content marketing', 'content strategy', 'sem', 'paid acquisition'],
  Growth: ['growth', 'experimentation', 'a/b testing', 'conversion optimisation', 'conversion optimization'],
  Sales: ['sales', 'account executive', 'quota', 'closing', 'saas sales', 'outbound'],
  'Enterprise Sales': ['enterprise sales', 'enterprise', 'complex sales', 'solution selling'],
  'Customer Success': ['customer success', 'account management', 'retention', 'onboarding customers'],
  'Sales Ops': ['sales ops', 'revenue operations', 'revops', 'salesforce', 'hubspot'],
  Operations: ['operations', 'business operations', 'bizops', 'process improvement', 'chief of staff'],
  Finance: ['finance', 'fp&a', 'financial modelling', 'financial modeling', 'accounting', 'forecasting'],
  'People / Recruiting': ['recruiting', 'recruitment', 'talent acquisition', 'sourcing', 'hr', 'people ops'],
  Leadership: ['leadership', 'people management', 'managing managers', 'team lead', 'head of', 'built teams', 'hiring'],
  Mentoring: ['mentoring', 'coaching', 'mentorship'],
  Communication: ['communication', 'stakeholder management', 'writing', 'presenting'],
  Testing: ['testing', 'test automation', 'qa', 'tdd', 'playwright', 'cypress', 'jest'],
  Playwright: ['playwright'],
  Cypress: ['cypress'],
  Jest: ['jest', 'vitest'],
  Selenium: ['selenium'],
  Performance: ['performance', 'optimisation', 'optimization', 'profiling', 'latency'],
  Fintech: ['fintech', 'payments', 'banking', 'ledger', 'compliance', 'kyc'],
  Healthtech: ['healthtech', 'health tech', 'healthcare', 'clinical', 'medtech'],
  Climate: ['climate', 'cleantech', 'energy', 'sustainability'],
  Startups: ['startup', 'startups', '0 to 1', 'zero to one', 'founding', 'early stage', 'seed stage'],
  'Open Source': ['open source', 'oss', 'open-source'],
};

/**
 * Aliases that INFER a skill rather than name it ("figma" is not "Product Design", "airflow" is not "Data Engineering").
 * Chat and job text still use them (good for matching); CV import ignores them so it never reports a skill the CV did not say.
 */
const WEAK: Record<string, string[]> = {
  React: ['next.js', 'nextjs'],
  PHP: ['laravel'],
  Elixir: ['phoenix'],
  'Node.js': ['express'],
  Django: ['fastapi', 'flask'],
  SQL: ['databases', 'database'],
  'Data Engineering': ['airflow', 'dbt', 'spark'],
  Snowflake: ['bigquery', 'redshift', 'data warehouse'],
  AWS: ['lambda', 's3', 'ec2'],
  Kubernetes: ['helm'],
  Docker: ['containers'],
  Terraform: ['pulumi'],
  'CI/CD': ['github actions', 'jenkins', 'gitlab ci'],
  'Distributed Systems': ['distributed', 'microservices', 'scalability', 'scaling'],
  'System Design': ['architecture', 'software architecture'],
  Observability: ['monitoring', 'prometheus', 'grafana', 'datadog', 'sre'],
  'Machine Learning': ['deep learning', 'pytorch', 'tensorflow', 'scikit-learn', 'sklearn'],
  'LLMs / GenAI': ['langchain', 'openai', 'agents'],
  'Data Science': ['statistics', 'pandas', 'numpy', 'analytics'],
  iOS: ['swiftui', 'uikit'],
  Android: ['jetpack compose'],
  'React Native': ['flutter', 'mobile development', 'mobile'],
  'Product Management': ['roadmap', 'roadmapping', 'prioritisation', 'prioritization'],
  'Product Strategy': ['go-to-market', 'gtm', 'positioning'],
  'Product Design': ['ux design', 'ui design', 'figma', 'design systems', 'interaction design'],
  'Brand Design': ['branding', 'visual design', 'illustration'],
  SEO: ['content marketing', 'content strategy', 'sem', 'paid acquisition'],
  Growth: ['experimentation', 'a/b testing', 'conversion optimisation', 'conversion optimization'],
  Sales: ['account executive', 'quota', 'closing', 'saas sales', 'outbound'],
  'Enterprise Sales': ['enterprise', 'complex sales', 'solution selling'],
  'Customer Success': ['account management', 'retention', 'onboarding customers'],
  'Sales Ops': ['revops', 'salesforce', 'hubspot'],
  Operations: ['bizops', 'process improvement', 'chief of staff'],
  Finance: ['fp&a', 'accounting', 'forecasting'],
  Leadership: ['head of', 'built teams', 'hiring', 'team lead'],
  Communication: ['stakeholder management', 'writing', 'presenting'],
  Testing: ['playwright', 'cypress', 'jest'],
  Performance: ['optimisation', 'optimization', 'profiling', 'latency'],
  Fintech: ['payments', 'banking', 'ledger', 'compliance', 'kyc'],
  Healthtech: ['healthcare', 'clinical'],
  Climate: ['energy', 'sustainability'],
  Startups: ['founding', 'early stage', 'seed stage', '0 to 1', 'zero to one'],
};

const ALIAS_INDEX: Array<{ alias: string; canonical: string; weak: boolean; re: RegExp }> = [];
for (const [canonical, aliases] of Object.entries(TAXONOMY)) {
  for (const alias of new Set([canonical.toLowerCase(), ...aliases])) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    // symbol-led aliases (c++, c#, .net) need looser boundaries; short aliases ("js", "ts") must not be the tail of "Node.js"
    const re = /^[a-z0-9]/.test(alias)
      ? new RegExp(`(?<![a-z0-9+#${alias.length <= 3 ? '.' : ''}])${escaped}(?![a-z0-9]|\\+\\+|#)`, 'i')
      : new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i');
    // an alias equal to the canonical name is never weak
    const weak = alias !== canonical.toLowerCase() && (WEAK[canonical] ?? []).includes(alias);
    ALIAS_INDEX.push({ alias, canonical, weak, re });
  }
}

export const KNOWN_SKILLS: string[] = Object.keys(TAXONOMY);

export interface SkillHit { skill: string; matched: string }

/** Every skill found with the exact words that matched. `strict` ignores aliases that only imply a skill (see WEAK). */
export function extractSkillHits(text: string, opts: { strict?: boolean } = {}): SkillHit[] {
  const found = new Map<string, string>();
  for (const { canonical, weak, re } of ALIAS_INDEX) {
    if (found.has(canonical) || (opts.strict && weak)) continue;
    const m = re.exec(text);
    if (m) found.set(canonical, m[0]);
  }
  // "go" is a common word: only keep Go if golang/"go," context or Go listed among other skills
  if (found.has('Go')) {
    const notVerb = String.raw`(?!\s+(?:ahead|home|to|for|on|out|back|away|through|and have|and see))`;
    const ok =
      /\bgolang\b/i.test(text) ||
      new RegExp(String.raw`(?:^|[,/(]\s*)Go\b` + notVerb, 'm').test(text) ||
      new RegExp(String.raw`\b(?:in|with|using|and|or)\s+[Gg]o\b` + notVerb).test(text) ||
      /\bGo\s*(?:\/|developer|engineer|services?|microservices?)\b/.test(text);
    const alt = [...found.keys()]
      .filter((c) => c !== 'Go')
      .flatMap((c) => [c.toLowerCase(), ...(TAXONOMY[c] ?? [])])
      .map((a) => a.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
      .join('|');
    const near = alt.length > 0 && new RegExp(String.raw`(?:(?:${alt})\s*(?:,|/|\+|and|or)\s+go\b(?!\s+(?:ahead|home|to|for|on|out|back|away)))|(?:\bgo\s*(?:,|/|\+|and|or)\s+(?:${alt})(?![a-z0-9]))`, 'i').test(text);
    if (!ok && !near) found.delete('Go');
  }
  if (found.has('Growth') && !/\b(growth\s+(marketing|engineer|lead|team|product)|growth\b.*\b(experiment|funnel|acquisition|activation))/i.test(text)) {
    found.delete('Growth');
  }
  found.delete('Hiring');
  return [...found].map(([skill, matched]) => ({ skill, matched }));
}

export function extractSkills(text: string, opts: { strict?: boolean } = {}): string[] {
  return extractSkillHits(text, opts).map((h) => h.skill);
}

/**
 * The taxonomy name for one skill as someone wrote it. A skill's own name wins over being an alias of a broader one
 * ("Playwright" stays Playwright, it does not become Testing), and an alias that only implies a skill (WEAK: "salesforce"
 * for Sales Ops) is not rewritten at all. This is the same rule strict extraction uses, so a CV preview and the stored
 * profile always show the same names.
 */
export function canonicalSkill(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  const own = KNOWN_SKILLS.find((c) => c.toLowerCase() === t);
  if (own) return own;
  return ALIAS_INDEX.find((a) => a.alias === t && !a.weak)?.canonical ?? null;
}

export function normalizeSkills(list: string[]): string[] {
  const out = new Set<string>();
  for (const s of list) out.add(canonicalSkill(s) ?? s.trim());
  return [...out].filter(Boolean);
}

const SENIORITY_RULES: Array<[RegExp, Seniority]> = [
  [/\b(head of|director|vp\b|vice president|cto|cpo|chief|principal|lead|engineering manager|manager of)\b/i, 'lead'],
  [/\b(staff|distinguished|architect)\b/i, 'staff'],
  [/\b(senior|sr\.?|iii|experienced)\b/i, 'senior'],
  [/\b(junior|jr\.?|graduate|grad|entry[- ]level|intern|associate)\b/i, 'junior'],
  [/\b(mid|mid-level|intermediate|ii)\b/i, 'mid'],
];

export function inferSeniority(title: string, years?: number | null): Seniority {
  for (const [re, level] of SENIORITY_RULES) if (re.test(title)) return level;
  if (years == null) return 'mid';
  if (years < 2) return 'junior';
  if (years < 5) return 'mid';
  if (years < 9) return 'senior';
  if (years < 13) return 'staff';
  return 'lead';
}

/** true when a job title states its own level ("Senior ...", "Junior ...", "Staff ...", "Head of ..."), so nobody needs to be asked again */
export const TITLE_LEVEL_RE = /\b(junior|jr\.?|senior|sr\.?|staff|principal|lead|head of|director|vp|chief|mid(?:-level)?|intermediate|graduate|entry[- ]level|intern)\b/i;

const YEAR_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const YEAR_WORD = Object.keys(YEAR_WORDS).join('|');

export function extractYears(text: string): number | null {
  const m =
    text.match(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)(?:\s+of)?(?:\s+(?:professional|work|industry|total))?(?:\s+experience)?/i) ??
    text.match(/(?:for|over|about|around|nearly)\s+(\d{1,2})\s+years?/i);
  if (m) {
    const n = Number(m[1]);
    return n >= 0 && n <= 50 ? n : null;
  }
  // "one year of Swift", "two years in finance", "for a year". "a year" is also a pay period ("50k a year"), so it needs a
  // following "of/in/with/as/experience" or a leading "for/over/about", and is skipped right after an amount.
  const w = new RegExp(String.raw`\b((?:(?:for|over|about|around|nearly|almost)\s+)?)(${YEAR_WORD})\s+years?\b`, 'gi');
  for (const hit of text.matchAll(w)) {
    const start = hit.index ?? 0;
    const tail = text.slice(start + hit[0].length);
    if (/^\s+ago\b/i.test(tail)) continue;
    if (!hit[1] && !/^\s+(?:of|in|with|as|using|experience)\b/i.test(tail)) continue;
    if (/[\d£$€]\s*[km]?\s*$/i.test(text.slice(Math.max(0, start - 12), start))) continue; // an amount, so a pay period
    return YEAR_WORDS[hit[2]!.toLowerCase()]!;
  }
  return null;
}

const CITIES = [
  'london', 'new york', 'nyc', 'san francisco', 'sf', 'bay area', 'berlin', 'paris', 'amsterdam', 'dublin', 'lisbon',
  'barcelona', 'madrid', 'munich', 'zurich', 'stockholm', 'copenhagen', 'warsaw', 'toronto', 'vancouver', 'austin',
  'seattle', 'boston', 'chicago', 'los angeles', 'denver', 'miami', 'singapore', 'sydney', 'melbourne', 'bangalore',
  'bengaluru', 'mumbai', 'delhi', 'hyderabad', 'pune', 'tel aviv', 'dubai', 'manchester', 'edinburgh', 'bristol',
  'cambridge', 'oxford', 'leeds', 'glasgow', 'liverpool', 'birmingham', 'remote', 'uk', 'united kingdom', 'usa', 'us',
  'europe', 'emea', 'canada', 'india', 'germany', 'france', 'spain',
  'sheffield', 'newcastle', 'nottingham', 'cardiff', 'belfast', 'brighton', 'southampton', 'york', 'exeter', 'leicester',
  'coventry', 'aberdeen', 'dundee', 'norwich', 'swansea', 'milton keynes', 'cheltenham', 'plymouth', 'portsmouth',
  'atlanta', 'philadelphia', 'houston', 'dallas', 'san diego', 'san jose', 'montreal', 'ottawa', 'calgary', 'rotterdam',
  'utrecht', 'hamburg', 'frankfurt', 'vienna', 'prague', 'budapest', 'brussels', 'oslo', 'helsinki', 'milan', 'rome',
  'krakow', 'istanbul', 'cairo', 'lagos', 'nairobi', 'cape town', 'johannesburg', 'auckland', 'tokyo', 'seoul', 'hong kong',
  'shanghai', 'beijing', 'jakarta', 'manila', 'kuala lumpur', 'bangkok',
];

const CITY_DISPLAY: Record<string, string> = { nyc: 'New York', sf: 'San Francisco', uk: 'UK', us: 'US', usa: 'US', emea: 'EMEA' };

const NOT_HOME = /(?:relocat\w*|mov(?:e|ing)|migrat\w*|fly(?:ing)?)\s+(?:\w+\s+){0,2}(?:to|for)\s+$|(?:\bnot|\boutside|\bexcept|\bother than|\brather than|\binstead of|\baway from|\bno)\s+(?:in\s+)?(?:the\s+)?$/i;

/** every place named, in the order written. A city after "relocate to" or "not in" is not where someone is based. */
export function extractLocations(text: string): string[] {
  const hits: Array<{ start: number; end: number; name: string }> = [];
  for (const c of CITIES) {
    if (c === 'remote') continue;
    const re = new RegExp(`(?<![a-z])${c.replace(/\s+/g, '\\s+')}(?![a-z])`, 'gi');
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      const before = text.slice(Math.max(0, start - 40), start);
      if ((c === 'us' || c === 'sf' || c === 'uk') && !new RegExp(`\\b(in|based in|from|near|around|to)\\s+(the\\s+)?$`, 'i').test(before)) continue;
      if (NOT_HOME.test(before)) continue;
      hits.push({ start, end: start + m[0].length, name: CITY_DISPLAY[c] ?? c.replace(/\b\w/g, (x) => x.toUpperCase()) });
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: string[] = [];
  let lastEnd = -1;
  for (const h of hits) {
    if (h.start < lastEnd) continue; // "York" inside "New York"
    lastEnd = h.end;
    if (!out.includes(h.name)) out.push(h.name);
  }
  return out;
}

export function extractLocation(text: string): string | null {
  return extractLocations(text)[0] ?? null;
}

const MODE_RES: Array<[Exclude<RemotePref, 'any'>, RegExp]> = [
  ['remote', /\b(?:fully remote|100% remote|remote[- ]first|remote only|work(?:ing)? from home|wfh|remote)\b/gi],
  ['hybrid', /\bhybrid\b/gi],
  ['onsite', /\b(?:on[- ]?site|in[- ]office|in the office|office[- ]based)\b/gi],
];
const NEG_BEFORE = /(?:\b(?:not|no|never|without|avoid|hate|rather not|don'?t want|do not want|don'?t like|do not like|won'?t do|can'?t do|cannot do|not into|not keen on)\b[^.,;!?\n]*?)$/i;
const LIST_GAP = /^\s*(?:,|\/|&|or|and|,\s*or|,\s*and|\s)\s*$/i;

export interface WorkModes { modes: Array<Exclude<RemotePref, 'any'>>; excluded: Array<Exclude<RemotePref, 'any'>> }

/** Work modes named in the text: all of them when listed together ("remote or hybrid"), minus any that were negated ("not remote"). */
export function extractWorkModes(text: string): WorkModes {
  const mentions: Array<{ kind: Exclude<RemotePref, 'any'>; start: number; end: number; neg: boolean }> = [];
  for (const [kind, re] of MODE_RES) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      const clause = text.slice(Math.max(0, start - 45), start);
      mentions.push({ kind, start, end: start + m[0].length, neg: NEG_BEFORE.test(clause) });
    }
  }
  mentions.sort((a, b) => a.start - b.start);
  const excluded = [...new Set(mentions.filter((m) => m.neg).map((m) => m.kind))];
  const pos = mentions.filter((m) => !m.neg);
  if (!pos.length) {
    if (!excluded.length) return { modes: [], excluded };
    return { modes: (['remote', 'hybrid', 'onsite'] as const).filter((k) => !excluded.includes(k)), excluded };
  }
  const connected = new Set<Exclude<RemotePref, 'any'>>();
  for (let i = 0; i + 1 < pos.length; i++) {
    if (pos[i].kind !== pos[i + 1].kind && LIST_GAP.test(text.slice(pos[i].end, pos[i + 1].start)) && pos[i + 1].start - pos[i].end <= 8) {
      connected.add(pos[i].kind);
      connected.add(pos[i + 1].kind);
    }
  }
  if (connected.size) return { modes: (['remote', 'hybrid', 'onsite'] as const).filter((k) => connected.has(k)), excluded };
  const kinds = new Set(pos.map((m) => m.kind));
  if (kinds.has('hybrid')) return { modes: ['hybrid'], excluded }; // "hybrid, 2 days remote"
  return { modes: [pos[0].kind], excluded };
}

export function extractRemotePref(text: string): RemotePref | null {
  const { modes } = extractWorkModes(text);
  if (modes.length === 1) return modes[0];
  if (modes.length > 1) return 'any';
  if (/\b(flexible|don'?t mind|either|any)\b/i.test(text) && /\b(remote|office|location)\b/i.test(text)) return 'any';
  return null;
}

export interface SalaryRange {
  min: number | null;
  max: number | null;
  currency: string;
}

const CUR_OF = (word: string): string => {
  const w = word.toLowerCase();
  if (w === '£' || /^(gbp|pounds?|quid)$/.test(w)) return 'GBP';
  if (w === '$' || /^(usd|dollars?|bucks)$/.test(w)) return 'USD';
  if (w === '€' || /^(eur|euros?)$/.test(w)) return 'EUR';
  return 'INR';
};

const AMOUNT_RE = /(?<![\w.,£$€₹])(?:(£|\$|€|₹)\s*|(gbp|usd|eur|inr)\s+)?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k\b|thousand\b|grand\b|lakhs?\b)?(?:\s*(gbp|usd|eur|inr|pounds?|dollars?|euros?|quid|bucks)\b)?/gi;
const NOT_PAY_AFTER = /^\+?\s*(?:years?|yrs?|months?|weeks?|days?|users?|requests?|rps|people|engineers?|employees?|customers?|clients?|stars?|lines|records|rows|events|%|x\b|times)|^\s*(?:an?|per|\/)\s*(?:hour|hr|day|h\b|week)/i;
const PAY_CONTEXT = /\b(?:salary|pay|paid|earn(?:ing|s)?|compensation|package|base|per (?:year|annum)|a year|annual(?:ly)?|p\.?a\b|ote)\b/i;
const MAX_ONLY = /(?:\bup to|\bmax(?:imum)?(?: of)?|\bno more than|\bat most|\bcapped at)\s*$/i;

interface Token { start: number; end: number; v: number; like: boolean; k: boolean; cur: string | null; hasMark: boolean; sym: boolean }

/**
 * Pay stated in free text. Accepts "£75,000", "75k", "75000 pounds", "GBP 70k", "70-85k", "$90k", "90 thousand", "at least 70k".
 * Returns only what was said: one number is a minimum (max stays null), two numbers are the stated range, "up to N" is a maximum only.
 * `bare` (the pay question was just asked): a plain 5 or 6 digit number, or "75", counts as pay.
 */
export function extractSalary(text: string, opts: { bare?: boolean } = {}): SalaryRange | null {
  const ctx = PAY_CONTEXT.test(text);
  const tokens: Token[] = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (NOT_PAY_AFTER.test(text.slice(end, end + 16))) continue;
    const base = Number(m[3].replace(/,/g, ''));
    const mult = m[4] ? (/^lakh/i.test(m[4]) ? 100000 : 1000) : 1;
    const sym = !!(m[1] || m[2]);
    const hasMark = sym || !!m[5] || !!m[4];
    let v = base * mult;
    const cur = m[1] ?? m[2] ?? m[5] ?? (m[4] && /^lakh/i.test(m[4]) ? 'inr' : null);
    if (mult === 1 && sym && v < 1000 && v >= 20) v *= 1000; // "£120-150" means thousands
    let like = false;
    if (hasMark) like = v >= 10000;
    else if (ctx || opts.bare) {
      if (v >= 10000 && v <= 1000000) like = true;
      else if (opts.bare && v >= 20 && v < 1000 && text.length < 30) { v *= 1000; like = true; }
    }
    tokens.push({ start, end, v, like, k: !!m[4], cur: cur ? CUR_OF(cur) : null, hasMark, sym });
  }
  const text2currency = (): string => /£|gbp|pounds?/i.test(text) ? 'GBP' : /€|eur\b|euros?/i.test(text) ? 'EUR' : /\$|usd|dollars?/i.test(text) ? 'USD' : /₹|inr|lakhs?/i.test(text) ? 'INR' : 'GBP';
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i];
    const b = tokens[i + 1];
    if (b && /^\s*(?:-|–|—|to|and|until)\s*$/i.test(text.slice(a.end, b.start))) {
      // "70-85k": the unit on one side applies to the other
      const av = !a.like && a.k === false && !a.hasMark && a.v < 1000 && b.k ? a.v * 1000 : a.v;
      const bv = !b.like && b.v < 1000 && a.k ? b.v * 1000 : b.v;
      const aLike = a.like || (av !== a.v);
      const bLike = b.like || (bv !== b.v);
      // "90000-120000 GBP": a currency or unit on one end marks the whole range; two plain pay-sized numbers in a close range are pay too
      const plainPair = !a.hasMark && !b.hasMark && av <= 1000000 && bv <= av * 3;
      if ((aLike || bLike || plainPair) && av >= 10000 && bv >= av && bv <= 5000000) return { min: av, max: bv, currency: a.cur ?? b.cur ?? text2currency() };
    }
    if (!a.like || a.v < 10000 || a.v > 5000000) continue;
    const before = text.slice(Math.max(0, a.start - 22), a.start);
    const currency = a.cur ?? text2currency();
    if (MAX_ONLY.test(before)) return { min: null, max: a.v, currency };
    return { min: a.v, max: null, currency };
  }
  return null;
}

/** an explicit "I would rather not say my pay" */
export function declinesPay(text: string, focus: string | null): boolean {
  const says = /\b(?:prefer not to (?:say|share|answer|disclose)|rather not (?:say|share|answer|disclose)|(?:don'?t|do not) (?:want|wish) to (?:say|share|disclose)|not (?:going )?to (?:say|share|disclose)|keep (?:it|that|this) private|no comment|negotiable|open on (?:pay|salary|money)|flexible on (?:pay|salary|money)|skip (?:this|pay|salary|it))\b/i.test(text);
  return says && (focus === 'salary' || /\b(pay|salary|money|comp|compensation|number|figure|it|that)\b/i.test(text));
}

export function titleFromText(text: string): string | null {
  const m =
    text.match(/\b(?:i am|i'm|im|working as|work as|role is|currently|i work as)\s+(?:a|an|the)?\s*([A-Za-z][A-Za-z/&\- ]{3,48}?(?:engineer|developer|designer|manager|scientist|analyst|lead|architect|director|founder|consultant|recruiter|marketer|executive|specialist|officer|head))/i) ??
    text.match(/\b((?:senior|staff|principal|lead|junior|head of|vp of)?\s*[A-Za-z/&\- ]{0,24}(?:engineer|developer|designer|product manager|data scientist|analyst|architect|marketer))\b/i);
  if (!m) return null;
  return m[1].trim().replace(/\s+/g, ' ').replace(/^(a|an|the)\s+/i, '').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function companyFromText(text: string): string | null {
  const m = text.match(/\b(?:at|for|with|join(?:ed)?)\s+([A-Z][A-Za-z0-9&.\-]+(?:\s+[A-Z][A-Za-z0-9&.\-]+){0,2})/);
  if (!m) return null;
  const c = m[1].trim();
  // a CV section heading after "with"/"at" across a line break is not an employer
  return /^(The|My|A|An|I|It|We|London|New York|San Francisco|Highlights|Summary|Experience|Skills|Education|Projects|Certifications?)$/i.test(c) ? null : c;
}

export function nameFromText(text: string): string | null {
  const m = text.match(/\b(?:my name is|i am called|call me|this is|i'm called)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/);
  return m ? m[1] : null;
}
