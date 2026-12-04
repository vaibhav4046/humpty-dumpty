// Shared contract between server and web. Erasable TS only (no enums) so Node 24 can run it directly.

export type Role = 'candidate' | 'company';
export type AgentName = 'humpty' | 'dumpty';
export type Seniority = 'junior' | 'mid' | 'senior' | 'staff' | 'lead';
export type RemotePref = 'remote' | 'hybrid' | 'onsite' | 'any';
export type Openness = 'active' | 'passive' | 'not_looking';
export type FitLabel = 'Excellent' | 'Strong' | 'Good' | 'Partial';
export type PipelineStage = 'saved' | 'intro_requested' | 'intro_made' | 'archived' | 'hired';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** false until the email link is used; always true when the server has no SMTP (local mode) */
  verified?: boolean;
}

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
  source: string; // 'seed' | 'remotive' | 'arbeitnow' | 'company'
  url: string;
  postedAt: string;
}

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
}

export interface Criterion {
  id: string;
  label: string;
  weight: number; // 1..5
  must: boolean;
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
  remote: RemotePref;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: string;
  equity: string;
  visa: boolean;
  startDate: string;
  pitch: string; // what candidates see (never the brief)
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
  createdAt: string;
}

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
  | { type: 'done'; message: ChatMessage }
  | { type: 'error'; message: string };

export const SENIORITY_ORDER: Seniority[] = ['junior', 'mid', 'senior', 'staff', 'lead'];
