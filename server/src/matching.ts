import type {
  CandidateMatch, CandidateProfile, Criterion, CriterionScore, FitLabel, HiringBrief, Job, JobMatch, MatchBreakdown,
  PipelineStage, RemotePref, Seniority,
} from '../../shared/types.ts';
import { SENIORITY_ORDER } from '../../shared/types.ts';
import { extractSkills } from './skills.ts';
import { TfIdf, clamp01, cosineDense, cosineSparse, hash32, joinList, tokenize } from './text.ts';

export type Embedder = (text: string) => Promise<number[] | null>;

const FX_TO_GBP: Record<string, number> = { GBP: 1, EUR: 0.85, USD: 0.78, INR: 0.0094 };
const toGbp = (n: number, cur: string): number => n * (FX_TO_GBP[cur] ?? 1);

export function fitLabel(score: number): FitLabel {
  return score >= 82 ? 'Excellent' : score >= 68 ? 'Strong' : score >= 52 ? 'Good' : 'Partial';
}

export function seniorityScore(a: Seniority, b: Seniority): number {
  const d = Math.abs(SENIORITY_ORDER.indexOf(a) - SENIORITY_ORDER.indexOf(b));
  return d === 0 ? 1 : d === 1 ? 0.6 : d === 2 ? 0.2 : 0;
}

export function locationScore(
  want: { location: string; remote: RemotePref },
  offer: { location: string; remote: RemotePref },
): number {
  const sameCity = !!want.location && !!offer.location && offer.location.toLowerCase().includes(want.location.toLowerCase());
  const sameRegion = /remote \((uk|europe|emea|global)\)/i.test(offer.location);
  if (offer.remote === 'remote') {
    if (want.remote === 'onsite') return sameCity ? 0.8 : 0.5;
    return sameRegion || sameCity || /global/i.test(offer.location) ? 1 : 0.85;
  }
  if (want.remote === 'remote') return sameCity ? 0.4 : 0.1;
  if (sameCity) return 1;
  return want.remote === 'any' ? 0.4 : 0.2;
}

/** 0..1: how well an offer range clears the other side's expectation (currency-aware). */
export function salaryScore(
  exp: { min: number | null; max: number | null; currency: string },
  offer: { min: number | null; max: number | null; currency: string },
): number {
  if (offer.max == null && offer.min == null) return 0.6;
  if (exp.min == null && exp.max == null) return 0.6;
  const offerTop = toGbp((offer.max ?? offer.min) as number, offer.currency);
  const offerLow = toGbp((offer.min ?? offer.max) as number, offer.currency);
  const expLow = toGbp((exp.min ?? exp.max) as number, exp.currency);
  if (offerTop >= expLow * 1.0) return offerLow >= expLow ? 1 : 0.85;
  const gap = (expLow - offerTop) / expLow;
  return clamp01(0.7 - gap * 4);
}

function profileText(p: CandidateProfile): string {
  return [p.headline, p.summary, p.currentTitle, p.skills.join(' '), p.industries.join(' '), p.goals.join(' ')].join('. ');
}

function jobText(j: Job): string {
  return [j.title, j.company, j.description, j.skills.join(' ')].join('. ');
}

function scaleSem(c: number, dense: boolean): number {
  return dense ? clamp01((c - 0.15) / 0.55) : clamp01(c / 0.45);
}

export interface JobMatchOptions {
  embed?: Embedder;
  /** jobId -> +1 (liked) / -1 (disliked) votes by this user */
  votes?: Map<string, number>;
  min?: number;
  limit?: number;
}

export async function matchJobs(profile: CandidateProfile, jobs: Job[], opts: JobMatchOptions = {}): Promise<JobMatch[]> {
  const tf = new TfIdf(jobs.map(jobText));
  const pText = profileText(profile);
  const pVec = tf.vector(pText);
  const pEmb = opts.embed ? await opts.embed(pText) : null;
  const mySkills = new Set(profile.skills.map((s) => s.toLowerCase()));
  const goalTokens = new Set(tokenize([...profile.goals, ...profile.industries].join(' ')));
  const out: JobMatch[] = [];

  for (const job of jobs) {
    const must = job.skills.slice(0, 3);
    const nice = job.skills.slice(3);
    const hitMust = must.filter((s) => mySkills.has(s.toLowerCase()));
    const hitNice = nice.filter((s) => mySkills.has(s.toLowerCase()));
    const totalW = must.length * 2 + nice.length || 1;
    const skills = (hitMust.length * 2 + hitNice.length) / totalW;

    const jt = jobText(job);
    let semantic = scaleSem(cosineSparse(pVec, tf.vector(jt)), false);
    if (pEmb && opts.embed) {
      const jEmb = await opts.embed(jt);
      if (jEmb) semantic = 0.5 * semantic + 0.5 * scaleSem(cosineDense(pEmb, jEmb), true);
    }

    const seniority = seniorityScore(profile.seniority, job.seniority);
    const location = locationScore({ location: profile.location, remote: profile.remotePref }, { location: job.location, remote: job.remote });
    const salary = salaryScore(
      { min: profile.salaryMin, max: profile.salaryMax, currency: profile.currency },
      { min: job.salaryMin, max: job.salaryMax, currency: job.currency },
    );
    const jobTokens = new Set(tokenize(jt));
    let goalHits = 0;
    for (const t of goalTokens) if (jobTokens.has(t)) goalHits++;
    const goals = goalTokens.size ? clamp01(goalHits / Math.min(goalTokens.size, 4)) : 0.5;

    const b: MatchBreakdown = { skills, seniority, location, salary, semantic, goals };
    let score = 100 * (0.36 * skills + 0.2 * semantic + 0.14 * seniority + 0.1 * location + 0.1 * salary + 0.1 * goals);

    const lowerDesc = jt.toLowerCase();
    for (const d of profile.dealbreakers) {
      const kw = d.toLowerCase().replace(/^(no|not|never|without)\s+/, '');
      if (kw.length > 3 && lowerDesc.includes(kw)) score -= 12;
    }
    const vote = opts.votes?.get(job.id);
    if (vote) score += vote * 5;
    score = Math.max(0, Math.min(100, Math.round(score)));

    const reasons: string[] = [];
    const gaps: string[] = [];
    if (hitMust.length || hitNice.length) reasons.push(`Your ${joinList([...hitMust, ...hitNice], 4)} experience lines up with what they need`);
    if (seniority === 1) reasons.push(`Right level: ${job.seniority}`);
    else if (seniority >= 0.6) reasons.push(`Close on level (${job.seniority})`);
    if (location >= 0.9) reasons.push(job.remote === 'remote' ? 'Works with your remote preference' : `Based in ${job.location}`);
    if (salary >= 0.85 && job.salaryMax) reasons.push(`Pay range ${job.currency} ${Math.round((job.salaryMin ?? job.salaryMax) / 1000)}–${Math.round(job.salaryMax / 1000)}k clears your expectation`);
    if (goals >= 0.5 && goalTokens.size) reasons.push('Matches things you said you want next');
    const missMust = must.filter((s) => !mySkills.has(s.toLowerCase()));
    if (missMust.length) gaps.push(`Missing from your profile: ${joinList(missMust, 3)}`);
    if (seniority < 0.6) gaps.push(`Level mismatch (they want ${job.seniority}, you are ${profile.seniority})`);
    if (location < 0.4) gaps.push(job.remote === 'remote' ? 'Region may not fit' : `On-site/hybrid in ${job.location}, not your preference`);
    if (salary < 0.7 && job.salaryMax) gaps.push('Pay range may be below your expectation');

    out.push({ job, score, fit: fitLabel(score), reasons: reasons.slice(0, 4), gaps: gaps.slice(0, 3), breakdown: b });
  }
  out.sort((a, b) => b.score - a.score);
  return out.filter((m) => m.score >= (opts.min ?? 40)).slice(0, opts.limit ?? 30);
}

// ---------- Hiring side ----------

export interface FeedbackSignal {
  candidate: CandidateProfile;
  action: 'save' | 'pass';
}

export interface CandidateRecord {
  id: string;
  name: string;
  source: 'network' | 'seed';
  profile: CandidateProfile;
  stage?: PipelineStage | 'new';
}

export interface CandidateMatchOptions {
  embed?: Embedder;
  feedback?: FeedbackSignal[];
  blind?: boolean;
  min?: number;
  limit?: number;
}

/** Learn a tiny skill/seniority preference from save/pass history. Returns a -6..+6 point adjuster. */
export function buildPreference(feedback: FeedbackSignal[]): (p: CandidateProfile) => number {
  const w = new Map<string, number>();
  const sen = new Map<string, number>();
  for (const f of feedback) {
    const d = f.action === 'save' ? 1 : -1;
    for (const s of f.candidate.skills) w.set(s, (w.get(s) ?? 0) + d);
    sen.set(f.candidate.seniority, (sen.get(f.candidate.seniority) ?? 0) + d);
  }
  const n = Math.max(1, feedback.length);
  return (p) => {
    if (!feedback.length) return 0;
    const sk = p.skills.reduce((a, s) => a + (w.get(s) ?? 0), 0) / Math.max(1, p.skills.length) / n;
    const se = (sen.get(p.seniority) ?? 0) / n;
    return Math.max(-6, Math.min(6, (sk * 10 + se * 4) * 2));
  };
}

function candidateText(p: CandidateProfile): string {
  return profileText(p);
}

function criterionScore(c: Criterion, p: CandidateProfile, text: string, tf: TfIdf, pVec: Map<string, number>, pEmb: number[] | null, cEmb: number[] | null): CriterionScore {
  const keywords = extractSkills(c.label);
  const mine = new Set(p.skills.map((s) => s.toLowerCase()));
  let score = 0;
  let evidence = '';
  if (keywords.length) {
    const hit = keywords.filter((k) => mine.has(k.toLowerCase()));
    score = hit.length / keywords.length;
    evidence = hit.length ? `Lists ${joinList(hit)}` : `No ${joinList(keywords)} on profile`;
    if (!hit.length) {
      const t = keywords.some((k) => text.toLowerCase().includes(k.toLowerCase()));
      if (t) { score = 0.5; evidence = `${joinList(keywords)} mentioned in summary`; }
    }
  }
  const years = c.label.match(/(\d{1,2})\+?\s*years?/i);
  if (years) {
    const need = Number(years[1]);
    const have = p.yearsExperience;
    const ys = have >= need ? 1 : clamp01(have / need);
    score = keywords.length ? (score + ys) / 2 : ys;
    evidence = `${have} years experience (wanted ${need}+)`;
  }
  if (/lead|manage|team|mentor|head of|built a team/i.test(c.label) && !keywords.length && !years) {
    const lead = p.skills.some((s) => /leadership|mentoring/i.test(s)) || p.seniority === 'lead' || p.seniority === 'staff';
    score = lead ? 0.85 : 0.3;
    evidence = lead ? `${p.seniority} level with leadership signals` : 'No leadership signals on profile';
  }
  let sem = scaleSem(cosineSparse(pVec, tf.vector(c.label)), false);
  if (pEmb && cEmb) sem = 0.5 * sem + 0.5 * scaleSem(cosineDense(pEmb, cEmb), true);
  if (!keywords.length && !years) {
    score = sem;
    evidence = sem > 0.5 ? 'Profile language closely matches this criterion' : sem > 0.25 ? 'Partial overlap with this criterion' : 'Little evidence on the profile';
  } else {
    score = clamp01(0.85 * score + 0.15 * sem);
  }
  return { criterionId: c.id, label: c.label, score: Math.round(score * 100) / 100, evidence };
}

export async function matchCandidates(brief: HiringBrief, cands: CandidateRecord[], opts: CandidateMatchOptions = {}): Promise<CandidateMatch[]> {
  const texts = cands.map((c) => candidateText(c.profile));
  const tf = new TfIdf(texts);
  const adjust = buildPreference(opts.feedback ?? []);
  const briefSkills = new Set(brief.skills.map((s) => s.toLowerCase()));
  const sigTokens = brief.signals.map((s) => tokenize(s));
  const antiTokens = brief.antiSignals.map((s) => tokenize(s));
  const criteria = brief.criteria.length ? brief.criteria : brief.skills.map((s, i) => ({ id: `c${i}`, label: s, weight: 3, must: i < 2 }));
  const critEmb = new Map<string, number[] | null>();
  if (opts.embed) for (const c of criteria) critEmb.set(c.id, await opts.embed(c.label));
  const out: CandidateMatch[] = [];

  for (let idx = 0; idx < cands.length; idx++) {
    const c = cands[idx];
    const p = c.profile;
    if (p.openness === 'not_looking') continue;
    const text = texts[idx];
    const pVec = tf.vector(text);
    const pEmb = opts.embed ? await opts.embed(text) : null;
    const scores = criteria.map((cr) => criterionScore(cr, p, text, tf, pVec, pEmb, critEmb.get(cr.id) ?? null));
    const wSum = criteria.reduce((a, b) => a + b.weight, 0) || 1;
    let base = scores.reduce((a, s, i) => a + s.score * criteria[i].weight, 0) / wSum;

    const have = new Set(p.skills.map((s) => s.toLowerCase()));
    const cover = briefSkills.size ? [...briefSkills].filter((s) => have.has(s)).length / briefSkills.size : base;
    base = 0.7 * base + 0.3 * cover;

    const sen = seniorityScore(p.seniority, brief.seniority);
    const loc = locationScore({ location: p.location, remote: p.remotePref }, { location: brief.location, remote: brief.remote });
    // the brief is the offer; the candidate's range is the expectation
    const payFit = salaryScore({ min: p.salaryMin, max: p.salaryMax, currency: p.currency }, { min: brief.salaryMin, max: brief.salaryMax, currency: brief.currency });

    let score = 100 * (0.62 * base + 0.16 * sen + 0.1 * loc + 0.12 * payFit);
    const tokens = new Set(tokenize(text));
    for (const sig of sigTokens) if (sig.length && sig.filter((t) => tokens.has(t)).length / sig.length >= 0.6) score += 2;
    for (const anti of antiTokens) if (anti.length && anti.filter((t) => tokens.has(t)).length / anti.length >= 0.6) score -= 6;
    score += adjust(p);

    const failedMust = scores.filter((s, i) => criteria[i].must && s.score < 0.4);
    if (failedMust.length) score = Math.min(score, 51);
    score = Math.max(0, Math.min(100, Math.round(score)));
    if (score < (opts.min ?? 38)) continue;

    const strong = [...scores].sort((a, b) => b.score - a.score).filter((s) => s.score >= 0.6).slice(0, 2).map((s) => s.label);
    const weak = failedMust.map((s) => s.label).slice(0, 1);
    const summary = [
      `${p.yearsExperience}y ${p.currentTitle}${p.currentCompany ? ` at ${p.currentCompany}` : ''}.`,
      strong.length ? `Strongest on ${joinList(strong, 2)}.` : '',
      weak.length ? `Must-have gap: ${weak[0]}.` : '',
    ].filter(Boolean).join(' ');

    out.push({
      candidateId: c.id,
      name: opts.blind ? `Candidate ${hash32(c.id).toString(36).slice(0, 4).toUpperCase()}` : c.name,
      headline: p.headline,
      currentTitle: p.currentTitle,
      currentCompany: p.currentCompany,
      seniority: p.seniority,
      yearsExperience: p.yearsExperience,
      location: p.location,
      skills: p.skills.slice(0, 8),
      openness: p.openness,
      fit: failedMust.length ? 'Partial' : fitLabel(score),
      score,
      criteria: scores,
      summary,
      recentlyStarted: c.source === 'seed' && hash32(c.id) % 6 === 0,
      stage: c.stage ?? 'new',
      source: c.source,
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, opts.limit ?? 40);
}
