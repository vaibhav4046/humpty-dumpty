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
  Vue: ['vue', 'vuejs', 'nuxt'],
  Angular: ['angular'],
  Svelte: ['svelte', 'sveltekit'],
  'Node.js': ['node', 'nodejs', 'node.js', 'express'],
  Django: ['django', 'fastapi', 'flask'],
  GraphQL: ['graphql'],
  'REST APIs': ['rest', 'restful', 'rest api', 'rest apis', 'api design'],
  PostgreSQL: ['postgres', 'postgresql', 'psql'],
  MySQL: ['mysql', 'mariadb'],
  MongoDB: ['mongodb', 'mongo'],
  Redis: ['redis'],
  Kafka: ['kafka', 'event streaming'],
  SQL: ['sql', 'databases', 'database'],
  'Data Engineering': ['data engineering', 'etl', 'airflow', 'dbt', 'spark', 'data pipelines', 'data pipeline'],
  Snowflake: ['snowflake', 'bigquery', 'redshift', 'data warehouse'],
  AWS: ['aws', 'amazon web services', 'lambda', 's3', 'ec2'],
  GCP: ['gcp', 'google cloud'],
  Azure: ['azure'],
  Kubernetes: ['kubernetes', 'k8s', 'helm'],
  Docker: ['docker', 'containers', 'containerisation', 'containerization'],
  Terraform: ['terraform', 'infrastructure as code', 'iac', 'pulumi'],
  'CI/CD': ['ci/cd', 'cicd', 'github actions', 'jenkins', 'gitlab ci', 'continuous integration'],
  'Distributed Systems': ['distributed systems', 'distributed', 'microservices', 'scalability', 'scaling'],
  'System Design': ['system design', 'architecture', 'software architecture'],
  Observability: ['observability', 'monitoring', 'prometheus', 'grafana', 'datadog', 'sre'],
  Security: ['security', 'appsec', 'infosec', 'cybersecurity', 'pentest', 'penetration testing'],
  'Machine Learning': ['machine learning', 'ml', 'deep learning', 'pytorch', 'tensorflow', 'scikit-learn', 'sklearn'],
  'LLMs / GenAI': ['llm', 'llms', 'genai', 'generative ai', 'rag', 'prompt engineering', 'langchain', 'openai', 'agents'],
  'Data Science': ['data science', 'statistics', 'pandas', 'numpy', 'analytics'],
  MLOps: ['mlops', 'model serving', 'feature store'],
  'Computer Vision': ['computer vision', 'opencv', 'image recognition'],
  NLP: ['nlp', 'natural language processing'],
  iOS: ['ios', 'swiftui', 'uikit'],
  Android: ['android', 'jetpack compose'],
  'React Native': ['react native', 'flutter', 'mobile development', 'mobile'],
  'Product Management': ['product management', 'product manager', 'roadmap', 'roadmapping', 'prioritisation', 'prioritization'],
  'Product Strategy': ['product strategy', 'go-to-market', 'gtm', 'positioning'],
  'User Research': ['user research', 'ux research', 'customer interviews', 'usability testing'],
  'Product Design': ['product design', 'ux design', 'ui design', 'figma', 'design systems', 'interaction design'],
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
  Performance: ['performance', 'optimisation', 'optimization', 'profiling', 'latency'],
  Fintech: ['fintech', 'payments', 'banking', 'ledger', 'compliance', 'kyc'],
  Healthtech: ['healthtech', 'health tech', 'healthcare', 'clinical', 'medtech'],
  Climate: ['climate', 'cleantech', 'energy', 'sustainability'],
  Startups: ['startup', 'startups', '0 to 1', 'zero to one', 'founding', 'early stage', 'seed stage'],
  'Open Source': ['open source', 'oss', 'open-source'],
};

const ALIAS_INDEX: Array<{ alias: string; canonical: string; re: RegExp }> = [];
for (const [canonical, aliases] of Object.entries(TAXONOMY)) {
  for (const alias of [canonical.toLowerCase(), ...aliases]) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    // symbol-led aliases (c++, c#, .net) need looser boundaries
    const re = /^[a-z0-9]/.test(alias)
      ? new RegExp(`(?<![a-z0-9+#])${escaped}(?![a-z0-9]|\\+\\+|#)`, 'i')
      : new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i');
    ALIAS_INDEX.push({ alias, canonical, re });
  }
}

export const KNOWN_SKILLS: string[] = Object.keys(TAXONOMY);

export function extractSkills(text: string): string[] {
  const found = new Set<string>();
  for (const { canonical, re } of ALIAS_INDEX) {
    if (found.has(canonical)) continue;
    // very short aliases ("go", "ts", "js", "py", "ml", "hr", "qa") only count when clearly a tech token
    if (re.test(text)) found.add(canonical);
  }
  // "go" is a common word: only keep Go if golang/"go," context or Go listed among other skills
  if (found.has('Go')) {
    const notVerb = String.raw`(?!\s+(?:ahead|home|to|for|on|out|back|away|through|and have|and see))`;
    const ok =
      /\bgolang\b/i.test(text) ||
      new RegExp(String.raw`(?:^|[,/(]\s*)Go\b` + notVerb, 'm').test(text) ||
      new RegExp(String.raw`\b(?:in|with|using|and|or)\s+[Gg]o\b` + notVerb).test(text) ||
      /\bGo\s*(?:\/|developer|engineer|services?|microservices?)\b/.test(text);
    const alt = [...found]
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
  if (found.has('Hiring') ) found.delete('Hiring');
  return [...found];
}

export function canonicalSkill(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  for (const [canonical, aliases] of Object.entries(TAXONOMY)) {
    if (canonical.toLowerCase() === t || aliases.includes(t)) return canonical;
  }
  return null;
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

export function extractYears(text: string): number | null {
  const m =
    text.match(/(\d{1,2})\s*\+?\s*(?:years?|yrs?)(?:\s+of)?(?:\s+(?:professional|work|industry|total))?(?:\s+experience)?/i) ??
    text.match(/(?:for|over|about|around|nearly)\s+(\d{1,2})\s+years?/i);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 50 ? n : null;
}

const CITIES = [
  'london', 'new york', 'nyc', 'san francisco', 'sf', 'bay area', 'berlin', 'paris', 'amsterdam', 'dublin', 'lisbon',
  'barcelona', 'madrid', 'munich', 'zurich', 'stockholm', 'copenhagen', 'warsaw', 'toronto', 'vancouver', 'austin',
  'seattle', 'boston', 'chicago', 'los angeles', 'denver', 'miami', 'singapore', 'sydney', 'melbourne', 'bangalore',
  'bengaluru', 'mumbai', 'delhi', 'hyderabad', 'pune', 'tel aviv', 'dubai', 'manchester', 'edinburgh', 'bristol',
  'cambridge', 'oxford', 'leeds', 'glasgow', 'liverpool', 'birmingham', 'remote', 'uk', 'united kingdom', 'usa', 'us',
  'europe', 'emea', 'canada', 'india', 'germany', 'france', 'spain',
];

const CITY_DISPLAY: Record<string, string> = { nyc: 'New York', sf: 'San Francisco', uk: 'UK', us: 'US', usa: 'US', emea: 'EMEA' };

export function extractLocation(text: string): string | null {
  const lower = text.toLowerCase();
  for (const c of CITIES) {
    if (c === 'remote') continue;
    const re = new RegExp(`(?<![a-z])${c.replace(/\s+/g, '\\s+')}(?![a-z])`, 'i');
    if (re.test(lower)) {
      if ((c === 'us' || c === 'sf' || c === 'uk') && !new RegExp(`\\b(in|based in|from|near|around|to)\\s+(the\\s+)?${c}\\b`, 'i').test(text)) continue;
      return CITY_DISPLAY[c] ?? c.replace(/\b\w/g, (m) => m.toUpperCase());
    }
  }
  return null;
}

export function extractRemotePref(text: string): RemotePref | null {
  if (/\b(fully remote|100% remote|remote[- ]first|remote only|work from home|wfh|remote)\b/i.test(text) && !/\bnot remote\b/i.test(text)) {
    if (/\bhybrid\b/i.test(text)) return 'hybrid';
    return 'remote';
  }
  if (/\bhybrid\b/i.test(text)) return 'hybrid';
  if (/\b(on[- ]?site|in[- ]office|in the office|office[- ]based)\b/i.test(text)) return 'onsite';
  if (/\b(flexible|don'?t mind|either|any)\b/i.test(text) && /\b(remote|office|location)\b/i.test(text)) return 'any';
  return null;
}

export interface SalaryRange {
  min: number | null;
  max: number | null;
  currency: string;
}

export function extractSalary(text: string): SalaryRange | null {
  const currency = /£|gbp|pounds?/i.test(text) ? 'GBP' : /€|eur\b|euros?/i.test(text) ? 'EUR' : /\$|usd|dollars?/i.test(text) ? 'USD' : /₹|inr|lakhs?/i.test(text) ? 'INR' : 'GBP';
  const num = (s: string, k?: string): number => {
    const n = Number(s.replace(/,/g, ''));
    return k && /k/i.test(k) ? n * 1000 : n;
  };
  const range = text.match(/[£$€₹]?\s*(\d{2,3}(?:,\d{3})?(?:\.\d+)?)\s*(k)?\s*(?:-|–|to|and)\s*[£$€₹]?\s*(\d{2,3}(?:,\d{3})?(?:\.\d+)?)\s*(k)?/i);
  if (range) {
    let a = num(range[1], range[2] ?? range[4]);
    let b = num(range[3], range[4] ?? range[2]);
    if (a < 1000 && b < 1000) { a *= 1000; b *= 1000; }
    if (a >= 10000 && b >= a) return { min: a, max: b, currency };
  }
  const single = text.match(/[£$€₹]\s*(\d{2,3}(?:,\d{3})?)\s*(k)?|(\d{2,3})\s*k\b/i);
  if (single) {
    let n = single[1] ? num(single[1], single[2]) : num(single[3], 'k');
    if (n < 1000) n *= 1000;
    if (n >= 10000) return { min: n, max: null, currency };
  }
  return null;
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
  return /^(The|My|A|An|I|It|We|London|New York|San Francisco)$/i.test(c) ? null : c;
}

export function nameFromText(text: string): string | null {
  const m = text.match(/\b(?:my name is|i am called|call me|this is|i'm called)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/);
  return m ? m[1] : null;
}
