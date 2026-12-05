import type {
  CandidateMatch, CandidateProfile, Criterion, CriterionScore, FitLabel, HiringBrief, Job, JobMatch, MatchBreakdown,
  PipelineStage, RemotePref, Seniority,
} from '../../shared/types.ts';
import { SENIORITY_ORDER } from '../../shared/types.ts';
import { learnedPoints } from './learn.ts';
import type { LearnedAdjust } from './learn.ts';
import { acceptedText, areasOf, modeWord, placeFit } from './placement.ts';
import type { Want } from './placement.ts';
import { TITLE_LEVEL_RE, extractSkills } from './skills.ts';
import { TfIdf, clamp01, cosineDense, cosineSparse, hash32, joinList, termCounts, tokenize } from './text.ts';
import type { Counts } from './text.ts';

export type Embedder = (text: string) => Promise<number[] | null>;

const FX_TO_GBP: Record<string, number> = { GBP: 1, EUR: 0.85, USD: 0.78, INR: 0.0094 };
const toGbp = (n: number, cur: string): number => n * (FX_TO_GBP[cur] ?? 1);
/** convert an amount between currencies via the rough built-in rates (directional only) */
export const convertPay = (n: number, from: string, to: string): number => toGbp(n, from) / (FX_TO_GBP[to] ?? 1);

export function fitLabel(score: number): FitLabel {
  return score >= 82 ? 'Excellent' : score >= 68 ? 'Strong' : score >= 52 ? 'Good' : 'Partial';
}

export function seniorityScore(a: Seniority, b: Seniority): number {
  const d = Math.abs(SENIORITY_ORDER.indexOf(a) - SENIORITY_ORDER.indexOf(b));
  return d === 0 ? 1 : d === 1 ? 0.6 : d === 2 ? 0.2 : 0;
}

/** job level minus person level, in steps (negative = the role is below the person) */
export const levelGap = (job: Seniority, person: Seniority): number => SENIORITY_ORDER.indexOf(job) - SENIORITY_ORDER.indexOf(person);

export function locationScore(want: Want, offer: { location: string; remote: RemotePref }): number {
  return placeFit(want, offer).score;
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

// Per-job text, term counts and lower-cased text, kept on the job object itself. Only frozen jobs (the shared, cached list from
// repo.allJobs) are remembered, so a job someone edits in place is never served stale.
interface JobInfo { text: string; counts: Counts; lower: string }
const jobInfos = new WeakMap<Job, JobInfo>();
function jobInfo(j: Job): JobInfo {
  let info = jobInfos.get(j);
  if (!info) {
    const text = jobText(j);
    info = { text, counts: termCounts(text), lower: text.toLowerCase() };
    if (Object.isFrozen(j)) jobInfos.set(j, info);
  }
  return info;
}

function scaleSem(c: number, dense: boolean): number {
  return dense ? clamp01((c - 0.15) / 0.55) : clamp01(c / 0.45);
}

// ---------- candidate side: jobs for a person ----------

/** Roles hard-demoted by a rule score no higher than this, below every list threshold (feed 35, matches 45, digest 60). */
export const HARD_CAP = 30;
/** A role two or more levels above the person is shown only as a stated stretch, below the Top matches threshold. */
export const STRETCH_CAP = 44;

const LEVEL_WORDS = /\b(junior|jr|senior|sr|staff|principal|lead|head|of|graduate|associate|mid|level|intern|entry|the|and)\b/g;
const titleCore = (t: string): Set<string> => new Set(tokenize(t.toLowerCase().replace(LEVEL_WORDS, ' ')));

function titleOverlap(a: string, b: string): number {
  const x = titleCore(a);
  const y = titleCore(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both);
}

/** The person's own dealbreaker that this posting states (not negated, e.g. "no on-call" in a posting is fine). Their text only. */
export function dealbreakerHit(dealbreakers: string[], text: string, alreadyLower = false): string | null {
  if (!dealbreakers.length) return null;
  const lower = alreadyLower ? text : text.toLowerCase();
  for (const d of dealbreakers) {
    const kw = d.toLowerCase().replace(/^(no|not|never|without)\s+/, '');
    for (const part of kw.split(/\s*(?:,|;|\bor\b|\band\b)\s*/).map((s) => s.replace(/^(no|not|never|without)\s+/, '').trim())) {
      if (part.length <= 3) continue;
      let at = lower.indexOf(part);
      while (at >= 0) {
        if (!/\b(no|not|without|never|zero|non|free of)\b[^.]{0,12}$/.test(lower.slice(Math.max(0, at - 18), at))) return d;
        at = lower.indexOf(part, at + 1);
      }
    }
  }
  return null;
}

export interface JobMatchOptions {
  /** embeds the profile text (and each job's, unless embedDoc is given) */
  embed?: Embedder;
  /** embeds each job's text; pass a cache-only embedder (embedCached) so ranking thousands of jobs never runs a model inline */
  embedDoc?: Embedder;
  /** jobId -> +1 (liked) / -1 (disliked) votes by this user */
  votes?: Map<string, number>;
  /** this person's own learned adjustment; weight 0 (or absent) leaves every score untouched */
  learned?: LearnedAdjust;
  min?: number;
  limit?: number;
}

export async function matchJobs(profile: CandidateProfile, jobs: Job[], opts: JobMatchOptions = {}): Promise<JobMatch[]> {
  // each job's text and term counts once (cached across requests), not three tokenizations per job per request
  const infos = jobs.map(jobInfo);
  const jobTexts = infos.map((x) => x.text);
  const jobCounts = infos.map((x) => x.counts);
  const tf = new TfIdf(jobCounts);
  const embedDoc = opts.embedDoc ?? opts.embed;
  const pText = profileText(profile);
  const pVec = tf.vector(pText);
  const pEmb = opts.embed ? await opts.embed(pText) : null;
  const mySkills = new Set(profile.skills.map((s) => s.toLowerCase()));
  const goalTokens = new Set(tokenize([...profile.goals, ...profile.industries].join(' ')));
  const want: Want = { location: profile.location, remote: profile.remotePref, modes: profile.remoteModes, locations: profile.locations };
  const areas = areasOf(want);
  const myTitle = profile.currentTitle || profile.headline;
  const out: JobMatch[] = [];

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const must = job.skills.slice(0, 3);
    const nice = job.skills.slice(3);
    const hitMust = must.filter((s) => mySkills.has(s.toLowerCase()));
    const hitNice = nice.filter((s) => mySkills.has(s.toLowerCase()));
    const totalW = must.length * 2 + nice.length || 1;
    const skills = (hitMust.length * 2 + hitNice.length) / totalW;

    const jt = jobTexts[i];
    let semantic = scaleSem(tf.cosineTo(pVec, jobCounts[i]), false);
    if (pEmb && embedDoc) {
      const jEmb = await embedDoc(jt);
      if (jEmb) semantic = 0.5 * semantic + 0.5 * scaleSem(cosineDense(pEmb, jEmb), true);
    }

    const gap = levelGap(job.seniority, profile.seniority);
    const seniority = seniorityScore(profile.seniority, job.seniority);
    const place = placeFit(want, { location: job.location, remote: job.remote }, areas);
    const location = place.score;
    const salary = salaryScore(
      { min: profile.salaryMin, max: profile.salaryMax, currency: profile.currency },
      { min: job.salaryMin, max: job.salaryMax, currency: job.currency },
    );
    const jobTokens = jobCounts[i];
    let goalHits = 0;
    for (const t of goalTokens) if (jobTokens.has(t)) goalHits++;
    const goals = goalTokens.size ? clamp01(goalHits / Math.min(goalTokens.size, 4)) : 0.5;

    const b: MatchBreakdown = { skills, seniority, location, salary, semantic, goals };
    let score = 100 * (0.34 * skills + 0.18 * semantic + 0.18 * seniority + 0.1 * location + 0.1 * salary + 0.1 * goals);
    if (gap === -1) score -= 4;

    const hitDealbreaker = dealbreakerHit(profile.dealbreakers, infos[i].lower, true);
    if (opts.learned && opts.learned.weight > 0) score += learnedPoints(opts.learned, job.skills);
    const vote = opts.votes?.get(job.id);
    if (vote) score += vote * 5;

    // hard rules last, so nothing learned or voted can lift a role past them
    const unrelated = job.skills.length >= 2 && profile.skills.length >= 2 && hitMust.length === 0 && skills < 0.3 && titleOverlap(job.title, myTitle) < 0.5;
    let hidden: JobMatch['hidden'];
    if (hitDealbreaker) hidden = 'dealbreaker';
    else if (gap <= -2) hidden = 'seniority';
    else if (unrelated) hidden = 'unrelated';
    if (hidden) score = Math.min(score, HARD_CAP);
    else if (gap >= 2) score = Math.min(score, STRETCH_CAP);
    score = Math.max(0, Math.min(100, Math.round(score)));

    const reasons: string[] = [];
    const gaps: string[] = [];
    if (hitDealbreaker) gaps.push(`Mentions "${hitDealbreaker}", one of your dealbreakers`);
    if (gap <= -2) gaps.push(`Below your level (they want ${job.seniority}, you are ${profile.seniority})`);
    else if (gap === -1) gaps.push(`A step below your level (${job.seniority})`);
    else if (gap >= 2) gaps.push(`A stretch: they want ${job.seniority}, you are ${profile.seniority}`);
    if (unrelated) gaps.push(`Different field: none of their main skills (${joinList(must, 3)}) are on your profile`);

    if (hitMust.length || hitNice.length) reasons.push(`Your ${joinList([...hitMust, ...hitNice], 4)} experience lines up with what they need`);
    if (gap === 0) reasons.push(`Right level: ${job.seniority}`);
    else if (Math.abs(gap) === 1) reasons.push(`Close on level (${job.seniority})`);
    if (place.mode === 'ok' && job.remote === 'remote' && (place.accepted === 'any' || place.accepted.includes('remote'))) reasons.push('Works with your remote preference');
    else if (place.mode === 'ok' && place.area === 'in') reasons.push(`Based in ${job.location}`);
    if (salary >= 0.85 && job.salaryMax) reasons.push(`Pay range ${job.currency} ${Math.round((job.salaryMin ?? job.salaryMax) / 1000)}–${Math.round(job.salaryMax / 1000)}k clears your expectation`);
    if (goals >= 0.5 && goalTokens.size) reasons.push('Matches things you said you want next');
    const missMust = must.filter((s) => !mySkills.has(s.toLowerCase()));
    if (missMust.length && !unrelated) gaps.push(`Missing from your profile: ${joinList(missMust, 3)}`);
    // work mode and place are two different statements
    if (place.mode !== 'ok') gaps.push(`${modeWord(job.remote)[0].toUpperCase()}${modeWord(job.remote).slice(1)} work; you prefer ${acceptedText(place.accepted)}`);
    if (job.remote !== 'remote' && place.area === 'out') gaps.push(`${job.location} is outside your area`);
    if (salary < 0.7 && job.salaryMax) gaps.push('Pay range may be below your expectation');

    out.push({
      job, score, fit: fitLabel(score), reasons: reasons.slice(0, 4), gaps: gaps.slice(0, 4), breakdown: b, fitNote: 'Your fit for this role',
      ...(hidden ? { hidden } : {}),
    });
  }
  out.sort((a, b) => b.score - a.score || a.job.id.localeCompare(b.job.id));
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
  /** embeds the criteria (and each candidate's text, unless embedDoc is given) */
  embed?: Embedder;
  /** embeds each candidate's text; a cache-only embedder (embedCached) keeps a large shortlist off the model */
  embedDoc?: Embedder;
  feedback?: FeedbackSignal[];
  /** hide names and employer names, except for people in `reveal` (they said yes) */
  blind?: boolean;
  /** candidate ids whose consent exists, so their names show even in blind mode */
  reveal?: Set<string>;
  /** lower-cased real names the employer asked to exclude (applied before names are hidden) */
  exclude?: Set<string>;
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

const PEOPLE_RE = /lead|manage|team|mentor|head of|built a team/i;
const LEAD_ONLY = /^(leadership|mentoring)$/i;

/** "led / mentored" criteria are answered from the leadership evidence fields, not from the word 'leadership' in skills. */
function leadershipScore(c: Criterion, p: CandidateProfile): { score: number; evidence: string } {
  const wantsMentor = /mentor|coach/i.test(c.label);
  const wantsLead = /\b(led|lead|leads|leading|manage[sd]?|managing|head of|built a team|team lead)\b/i.test(c.label) || !wantsMentor;
  const leads = (p.leadsPeople ?? 0) > 0 || p.leadershipEvidence?.some((e) => /\b(led|lead|managed|ran|headed|oversaw|supervised)\b/i.test(e)) === true;
  const mentors = (p.mentorsPeople ?? 0) > 0 || p.leadershipEvidence?.some((e) => /mentor|coach/i.test(e)) === true;
  const asked = [...(wantsLead ? [leads] : []), ...(wantsMentor ? [mentors] : [])];
  if (asked.some(Boolean)) {
    const quotes = (p.leadershipEvidence ?? []).slice(0, 2);
    const fallback = leads && wantsLead && p.leadsPeople ? `Led a team of ${p.leadsPeople}` : `Mentored ${p.mentorsPeople ?? 'others'}`;
    return { score: asked.every(Boolean) ? 0.95 : 0.8, evidence: quotes.length ? quotes.join('; ') : fallback };
  }
  const soft = p.skills.some((s) => /leadership|mentoring/i.test(s)) || p.seniority === 'lead' || p.seniority === 'staff';
  return soft
    ? { score: 0.55, evidence: `${p.seniority} level, but no explicit "led" or "mentored" evidence on the profile` }
    : { score: 0.25, evidence: 'No leadership or mentoring evidence on the profile' };
}

function criterionScore(c: Criterion, p: CandidateProfile, text: string, tf: TfIdf, pVec: Map<string, number>, pEmb: number[] | null, cEmb: number[] | null): CriterionScore {
  const keywords = extractSkills(c.label);
  const years = c.label.match(/(\d{1,2})\+?\s*years?/i);
  if (PEOPLE_RE.test(c.label) && !years && keywords.every((k) => LEAD_ONLY.test(k))) {
    const r = leadershipScore(c, p);
    return { criterionId: c.id, label: c.label, score: r.score, evidence: r.evidence };
  }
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
  if (years) {
    const need = Number(years[1]);
    const have = p.yearsExperience;
    const ys = have >= need ? 1 : clamp01(have / need);
    score = keywords.length ? (score + ys) / 2 : ys;
    evidence = `${have} years experience (wanted ${need}+)`;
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

const STEP_DOWN: Record<FitLabel, FitLabel> = { Excellent: 'Strong', Strong: 'Good', Good: 'Partial', Partial: 'Partial' };
/** highest score each label can hold */
const LABEL_CEIL: Record<FitLabel, number> = { Excellent: 100, Strong: 81, Good: 67, Partial: 51 };
const MUST_FAIL_BELOW = 0.4;

const initialsOf = (name: string): string => name.split(/\s+/).filter(Boolean).slice(0, 3).map((w) => `${w[0].toUpperCase()}.`).join('') || '?';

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
  const levelStated = brief.levelKnown === true || TITLE_LEVEL_RE.test(brief.roleTitle);
  const mustTotal = criteria.filter((c) => c.must).length;
  const out: CandidateMatch[] = [];

  for (let idx = 0; idx < cands.length; idx++) {
    const c = cands[idx];
    const p = c.profile;
    if (p.openness === 'not_looking') continue;
    if (opts.exclude?.has(c.name.toLowerCase())) continue;
    const text = texts[idx];
    const pVec = tf.vector(text);
    const embedDoc = opts.embedDoc ?? opts.embed;
    const pEmb = embedDoc ? await embedDoc(text) : null;
    const scores = criteria.map((cr) => criterionScore(cr, p, text, tf, pVec, pEmb, critEmb.get(cr.id) ?? null));
    const wSum = criteria.reduce((a, b) => a + b.weight, 0) || 1;
    let base = scores.reduce((a, s, i) => a + s.score * criteria[i].weight, 0) / wSum;

    const have = new Set(p.skills.map((s) => s.toLowerCase()));
    const cover = briefSkills.size ? [...briefSkills].filter((s) => have.has(s)).length / briefSkills.size : base;
    base = 0.7 * base + 0.3 * cover;

    const sen = seniorityScore(p.seniority, brief.seniority);
    const place = placeFit(
      { location: p.location, remote: p.remotePref, modes: p.remoteModes, locations: p.locations },
      { location: brief.location, remote: brief.remote },
    );
    // the brief is the offer; the candidate's range is the expectation
    const payFit = salaryScore({ min: p.salaryMin, max: p.salaryMax, currency: p.currency }, { min: brief.salaryMin, max: brief.salaryMax, currency: brief.currency });

    let score = 100 * (0.62 * base + 0.16 * sen + 0.1 * place.score + 0.12 * payFit);
    const tokens = termCounts(text);
    for (const sig of sigTokens) if (sig.length && sig.filter((t) => tokens.has(t)).length / sig.length >= 0.6) score += 2;
    for (const anti of antiTokens) if (anti.length && anti.filter((t) => tokens.has(t)).length / anti.length >= 0.6) score -= 6;
    score += adjust(p);

    // a person two levels under the role must not outrank a person at the level (only when the manager stated the level)
    const gap = levelGap(p.seniority, brief.seniority);
    if (levelStated) {
      if (gap <= -2) score = Math.min(score - 15, 59);
      else if (gap === -1) score -= 5;
      else if (gap >= 2) score -= 8;
    }
    score = Math.max(0, Math.min(100, Math.round(score)));

    // graded cap: one failed must-have costs one label step; two or more cap at Partial
    const failedMust = scores.filter((s, i) => criteria[i].must && s.score < MUST_FAIL_BELOW);
    if (failedMust.length) {
      const target = failedMust.length >= 2 ? 'Partial' : STEP_DOWN[fitLabel(score)];
      score = Math.max(0, Math.min(score - 4, LABEL_CEIL[target]));
    }
    if (score < (opts.min ?? 38)) continue;

    const blind = !!opts.blind && !opts.reveal?.has(c.id);
    const company = p.currentCompany;
    const strong = [...scores].sort((a, b) => b.score - a.score).filter((s) => s.score >= 0.6).slice(0, 3);
    const gaps = [
      ...failedMust.slice(0, 3).map((s) => `Must-have not shown: ${s.label}`),
      ...(levelStated && gap <= -1 ? [`${p.seniority} level; the role is ${brief.seniority}`] : []),
      ...(levelStated && gap >= 2 ? [`More senior than the role (${p.seniority} vs ${brief.seniority})`] : []),
      ...(brief.remote !== 'remote' && place.area === 'out' ? [`Based in ${p.location}; the role is in ${brief.location}`] : []),
      ...(place.mode !== 'ok' ? [`Prefers ${acceptedText(place.accepted)} work; the role is ${modeWord(brief.remote)}`] : []),
      ...(payFit < 0.7 ? ['Pay expectation may be above the range'] : []),
    ];
    const topReasons = [
      ...strong.map((s) => `${s.label}: ${s.evidence}`),
      ...(levelStated && gap === 0 ? [`Right level (${p.seniority})`] : []),
      ...(place.mode === 'ok' && place.area === 'in' && brief.remote !== 'remote' ? [`Based in ${p.location}`] : []),
    ].slice(0, 4);
    const summary = [
      `${p.yearsExperience}y ${p.currentTitle}${company && !blind ? ` at ${company}` : ''}.`,
      strong.length ? `Strongest on ${joinList(strong.slice(0, 2).map((s) => s.label), 2)}.` : '',
      failedMust.length ? `Must-have gap: ${failedMust[0].label}.` : '',
    ].filter(Boolean).join(' ');
    const label = fitLabel(score);
    const initials = initialsOf(c.name);

    out.push({
      candidateId: c.id,
      name: blind ? `Candidate ${initials}` : c.name,
      headline: blind && company ? p.headline.replace(new RegExp(company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'a company') : p.headline,
      currentTitle: p.currentTitle,
      currentCompany: blind ? '' : company,
      seniority: p.seniority,
      yearsExperience: p.yearsExperience,
      location: p.location,
      skills: p.skills.slice(0, 8),
      openness: p.openness,
      fit: label,
      fitLabel: label,
      score,
      mustHavesMet: `${mustTotal - failedMust.length} of ${mustTotal}`,
      topReasons,
      gaps: gaps.slice(0, 5),
      fitNote: 'Their fit for you',
      blind,
      initials,
      criteria: scores,
      summary,
      recentlyStarted: c.source === 'seed' && hash32(c.id) % 6 === 0,
      stage: c.stage ?? 'new',
      source: c.source,
      isDemo: c.source === 'seed',
    });
  }
  out.sort((a, b) => b.score - a.score || a.candidateId.localeCompare(b.candidateId));
  return out.slice(0, opts.limit ?? 40);
}

