// Shared contract between server and web. Erasable TS only (no enums) so Node 24 can run it directly.

export type Role = 'candidate' | 'company';
export type AgentName = 'humpty' | 'dumpty';
export type Seniority = 'junior' | 'mid' | 'senior' | 'staff' | 'lead';
export type RemotePref = 'remote' | 'hybrid' | 'onsite' | 'any';
export type Openness = 'active' | 'passive' | 'not_looking';
export type FitLabel = 'Excellent' | 'Strong' | 'Good' | 'Partial';
/** 'withdrawn' = the candidate said yes, then revoked (set only through the candidate's revoke action) */
export type PipelineStage = 'saved' | 'intro_requested' | 'intro_made' | 'screen' | 'interview' | 'offer' | 'archived' | 'hired' | 'withdrawn';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** false until the email link is used; always true when the server has no SMTP (local mode) */
  verified?: boolean;
}

/** One role from the CV. `bullets` are achievement lines the candidate approved word for word (never generated). */
export interface ExperienceEntry { title: string; company: string; period: string; bullets?: string[] }

export interface CandidateProfile {
  headline: string;
  summary: string;
  currentTitle: string;
  currentCompany: string;
  yearsExperience: number;
  seniority: Seniority;
  skills: string[];
  industries: string[];
  location: string;
  remotePref: RemotePref;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string;
  goals: string[];
  dealbreakers: string[];
  openness: Openness;
  /** true once the candidate has actually told us (default 'passive' is only a placeholder) */
  opennessKnown?: boolean;
  /** true = hide roles that refuse visa sponsorship; undefined = not asked yet */
  needsSponsorship?: boolean;
  /** true = the candidate explicitly chose not to state pay (counts as answered for completeness) */
  salaryDeclined?: boolean;
  /** work modes the candidate accepts when more than one ("remote or hybrid" => ['remote','hybrid']); remotePref is 'any' then */
  remoteModes?: RemotePref[];
  /** every area the candidate would work in ("Leeds or Manchester" => ['Leeds','Manchester']); location stays the first/main one */
  locations?: string[];
  /** CV facts: every role found, education lines and leadership evidence. Never guessed, only read from the text. */
  experience?: ExperienceEntry[];
  /** true = `summary` was written (or approved) by the candidate; otherwise it is generated and is never used as a CV fact */
  summaryByUser?: boolean;
  education?: string[];
  /** largest team the candidate says they led/managed (people), from the CV or chat */
  leadsPeople?: number;
  /** largest number of people they say they mentored */
  mentorsPeople?: number;
  /** short quotes proving the two numbers above ("Led a team of four") */
  leadershipEvidence?: string[];
  /** 0..1, how complete the profile is (drives the interview "progress" meter) */
  completeness: number;
}

export interface Job {
  id: string;
  company: string;
  title: string;
  description: string;
  skills: string[];
  seniority: Seniority;
  location: string;
  remote: RemotePref;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string;
  source: string; // 'seed' | 'remotive' | 'arbeitnow' | 'company' | 'greenhouse:<token>' ...
  url: string;
  postedAt: string;
  // ---- provenance and honesty (all optional so seeds and older rows stay valid) ----
  /** the provider's id for this posting (used for the liveness re-check) */
  extId?: string;
  /** set when the posting has no recognised skills, so it is kept and grouped instead of dropped */
  category?: string;
  /** human name of where this role came from, e.g. "Remotive" or "Greenhouse (stripe)" */
  sourceLabel?: string;
  /** the original posting; the apply link must be this */
  sourceUrl?: string;
  firstSeenAt?: string;
  lastSeenAt?: string;
  /** true = the posting itself states a pay range; false = anything shown for it is an estimate */
  payStated?: boolean;
  /** closed roles are hidden from feeds; they stay readable for people tracking them */
  status?: 'open' | 'closed';
  /** every place this role was found (the canonical row keeps all of them) */
  sources?: Array<{ source: string; label: string; url: string }>;
  /** user id of the employer who verified they own the company domain */
  claimedBy?: string | null;
  /** the claimed domain looks like the company name (false for a lookalike or when unclaimed); a hint, not proof */
  domainMatch?: boolean;
  /** true for fictional seed data */
  isDemo?: boolean;
}

/** Guest-safe job view served by GET /api/public/jobs: employer-origin roles only, no personal data. */
export interface PublicJob {
  id: string; title: string; company: string; location: string; remote: RemotePref; seniority: Seniority; category: string;
  skills: string[]; salaryMin: number | null; salaryMax: number | null; currency: string; payStated: boolean;
  postedAt: string; firstSeenAt: string; lastSeenAt: string;
  source: string; sourceLabel: string; sourceUrl: string; excerpt: string; claimed: boolean;
  /** with `claimed`: does the verified domain look like the company's name? false = show "domain verified: <domain>" and nothing stronger */
  domainMatch: boolean;
}

/** GET /api/public/companies: an employer with open public roles. The public page for one is `/jobs?q=<name>`. */
export interface PublicCompany { name: string; openJobs: number; claimed: boolean }

/** GET /api/public/invites/:token. `boardIds` are `provider:token` ids to pre-select in the claim flow. */
export interface InviteInfo { company: string; boardIds: string[] }
/** POST /api/dumpty/invites. The link is returned, never emailed. */
export interface InviteCreated extends InviteInfo { link: string; expiresAt: string }

export interface MatchBreakdown {
  skills: number; // 0..1
  seniority: number;
  location: number;
  salary: number;
  semantic: number;
  goals: number;
}

export interface JobMatch {
  job: Job;
  score: number; // 0..100
  fit: FitLabel;
  reasons: string[];
  gaps: string[];
  breakdown: MatchBreakdown;
  /** 'Your fit for this role' (candidate side; the employer side says 'Their fit for you') */
  fitNote?: string;
  /** set when a hard rule demoted this role below every list threshold (see docs/API-MATCHING.md) */
  hidden?: 'seniority' | 'dealbreaker' | 'unrelated';
  /** how this fit moved since the profile last changed, with a one-line reason; absent when nothing moved */
  change?: MatchChange;
}

export interface MatchChange {
  delta: number;
  previousScore: number;
  previousFit: FitLabel;
  reason: string;
}

export interface Criterion {
  id: string;
  label: string;
  weight: number; // 1..5
  must: boolean;
  /** Dumpty guessed this must-have (not stated by the manager): it asks to confirm before the brief counts it */
  inferred?: boolean;
}

export interface HiringBrief {
  roleTitle: string;
  roleSummary: string;
  seniority: Seniority;
  /** true once the hiring manager has actually stated the level */
  levelKnown?: boolean;
  criteria: Criterion[];
  skills: string[];
  signals: string[];
  antiSignals: string[];
  location: string;
  /** every city named when the manager listed several ("Leeds or Manchester"); location holds them joined with " or " */
  locations?: string[];
  remote: RemotePref;
  /** the manager said "<place> or remote": remote is 'hybrid' (either works) and the pitch says so */
  remoteOk?: boolean;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string;
  equity: string;
  visa: boolean;
  startDate: string;
  pitch: string; // what candidates see (never the brief)
  /** true while the pitch is Dumpty's own draft: it does not count as answered until the manager confirms or rewrites it */
  pitchDrafted?: boolean;
  // ---- briefing-call slots (all optional so older briefs stay valid) ----
  /** the team they join ("Payments platform, 6 engineers") */
  team?: string;
  /** who they report to ("the CTO") */
  reportsTo?: string;
  /** why the role is open now (growth, backfill, new product) */
  whyOpen?: string;
  /** the interview steps, in order */
  interviewSteps?: string[];
  niceToHaves?: string[];
  /** hard no-gos for this role (shown to the employer, never scored as anti-signals) */
  dealbreakers?: string[];
  completeness: number;
}

export interface CriterionScore {
  criterionId: string;
  label: string;
  score: number; // 0..1
  evidence: string;
}

export interface CandidateMatch {
  candidateId: string;
  /** hidden when blind mode is on */
  name: string;
  headline: string;
  currentTitle: string;
  currentCompany: string;
  seniority: Seniority;
  yearsExperience: number;
  location: string;
  skills: string[];
  openness: Openness;
  fit: FitLabel;
  score: number; // 0..100 (internal ranking, UI shows fit label)
  criteria: CriterionScore[];
  summary: string;
  recentlyStarted: boolean;
  stage: PipelineStage | 'new';
  source: 'network' | 'seed';
  /** true for fictional seed candidates (same fact as source === 'seed', as an explicit flag) */
  isDemo?: boolean;
  /** same as fit, named for the UI contract */
  fitLabel?: FitLabel;
  /** 'x of y' must-have criteria met */
  mustHavesMet?: string;
  topReasons?: string[];
  gaps?: string[];
  /** 'Their fit for you' (employer side; the candidate side says 'Your fit for this role') */
  fitNote?: string;
  /** true when name / employer are hidden because blind mode is on and no consent exists yet */
  blind?: boolean;
  initials?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  text: string;
  ts: number;
}

export interface Role_ {
  id: string;
  title: string;
  company: string;
  brief: HiringBrief;
  briefVersion: number;
  /** true = shown to candidates on Humpty's job board */
  listed?: boolean;
  /** optional https scheduling link included in the intro email to both sides */
  schedulingUrl?: string;
  /** the claimed company (companies.id) this role hires for; null = the company name is free text and unverified */
  companyId?: string | null;
  /** true when the role's company is claimed (domain-verified) by this role's owner: required to introduce real candidates */
  companyVerified?: boolean;
  createdAt: string;
}

/** What a candidate agreed to share, on a pipeline board item once the intro is accepted. email is null only if none is on file. */
export interface PipelineContact { name: string; email: string | null; simulated: boolean; schedulingUrl: string | null }

export interface PipelineEntry {
  id: string;
  roleId: string;
  candidateId: string;
  stage: PipelineStage;
  note: string;
  updatedAt: string;
}

export interface OutboxEmail {
  id: string;
  to: string;
  subject: string;
  body: string;
  kind: 'intro' | 'digest' | 'decline' | 'pitch' | 'system';
  /** local = stays in this outbox; pending/sent/failed = real SMTP delivery */
  status?: 'local' | 'pending' | 'sent' | 'failed';
  createdAt: string;
}

/** Server-sent events emitted by POST /api/chat/:agent */
export type ChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'profile'; profile: CandidateProfile }
  | { type: 'brief'; brief: HiringBrief; roleId: string }
  | { type: 'heard'; changes: HeardChange[] }
  | { type: 'done'; message: ChatMessage; heard?: HeardChange[] }
  | { type: 'error'; message: string };

/** One thing Humpty understood from a message or an edit, so the UI can show "I understood: ..." */
export interface HeardChange {
  /** profile key (currentTitle, yearsExperience, skills, goals, dealbreakers, location, remotePref, remoteModes, openness, needsSponsorship, currentCompany) or 'salary' */
  field: string;
  label: string;
  before: string | number | boolean | string[] | null;
  after: string | number | boolean | string[] | null;
  /** plain sentence, e.g. "Removed 'relocate' from your goals." */
  text: string;
}

export const SENIORITY_ORDER: Seniority[] = ['junior', 'mid', 'senior', 'staff', 'lead'];
