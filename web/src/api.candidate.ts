// Candidate-side calls added for the trust fixes (profile edit, search, consent card, settings). Types mirror docs/API-*.md.
import type { CandidateProfile, ExperienceEntry, FitLabel, HeardChange, Job, MatchChange } from '../../shared/types';
import type { FeedItem, TrackerStatus } from './api';
import { del, get, post, request } from './api';

// ---- profile edit (docs/API-PROFILE-EDIT.md) ----
export interface ListOps { add?: string[]; remove?: string[]; set?: string[] }
export interface ProfilePatch {
  headline?: string | null;
  /** your own summary; null goes back to the generated one */
  summary?: string | null;
  /** the whole role list, with the achievement lines you approved */
  experience?: ExperienceEntry[] | null;
  currentTitle?: string | null;
  currentCompany?: string | null;
  yearsExperience?: number | null;
  seniority?: CandidateProfile['seniority'];
  location?: string | null;
  remotePref?: CandidateProfile['remotePref'];
  remoteModes?: Array<'remote' | 'hybrid' | 'onsite'> | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  currency?: string;
  salaryDeclined?: boolean;
  needsSponsorship?: boolean | null;
  openness?: CandidateProfile['openness'] | null;
  skills?: ListOps;
  goals?: ListOps;
  dealbreakers?: ListOps;
}
export interface ProfilePatchResult { profile: CandidateProfile; completeness: number; missing: string[]; changes: HeardChange[] }

export interface CvResult {
  found: Array<{ field: string; value: string }>;
  ignored: string[];
  applied: boolean;
  profile?: CandidateProfile;
  /** roles read from the CV with their achievement lines (preview only); tick the lines to keep */
  roles?: ExperienceEntry[];
}

// ---- tracker, drafts, outreach ----
export interface TrackerItemX {
  id: string; job: Job; status: TrackerStatus; note: string; updatedAt: string;
  appliedAt: string | null; nextActionAt: string | null; followUpNote: string; followUpDue: boolean; postingClosed: boolean;
  /** a message you can send yourself, present once the follow-up date has passed */
  followUpDraft: string | null;
}
export interface TrackerSave { status: TrackerStatus; note?: string; nextActionAt?: string | null; followUpNote?: string }
export interface SavedDraft { id: string; jobId: string; title: string; company: string; createdAt: string; cv: string; coverLetter: string; matchedSkills: string[]; notOnYourProfile: string[]; notice: string }
export interface OutreachX { jobId: string; job: { title: string; company: string }; text: string; applyUrl: string; lookupHint: string; notice: string; removed: Array<{ unit: string }> }

// ---- search (docs/API-MATCHING.md section 2) ----
export type FeedItemX = FeedItem & { fitNote?: string; change?: MatchChange; hiddenReason?: HiddenKey };
export type HiddenKey = 'visa' | 'dealbreaker' | 'seniority' | 'unrelated' | 'passed' | 'closed';
export type HiddenReasons = Record<HiddenKey, number>;
export interface JobSearchResult {
  items: FeedItemX[];
  total: number;
  limit: number;
  offset: number;
  sort: 'match' | 'recent' | 'pay';
  hiddenCount: number;
  hiddenReasons: HiddenReasons;
  unpricedExcluded?: number;
  hidden?: FeedItemX[];
  ready: boolean;
  needsSponsorship: boolean | null;
}
export interface Liveness { state: 'open' | 'closed' | 'unknown'; checkedAt: string; mayBeClosed: boolean; cached: boolean }

// ---- consent card (section 3) ----
export interface IntroCard {
  roleTitle: string;
  company: string;
  pay: { min: number | null; max: number | null; currency: string; label: 'stated' | 'estimated' | 'not stated'; text: string };
  location: string;
  workMode: string;
  fit: { label: FitLabel; score: number; reasons: string[]; gaps: string[]; note: string };
  pitch: string;
  willShare: string[];
  willNotShare: string[];
  alreadyShared: boolean;
  canRevoke: boolean;
  revokeNote: string;
  isDemo?: boolean;
  /** the employer proved they control this company's domain; null = unverified */
  verifiedCompany?: { name: string; domain: string; domainMatch: boolean } | null;
  /** where the employer's process is with you now: screen, interview, offer, hired, archived ... */
  stage?: string | null;
}
export type IntroStatus = 'requested' | 'accepted' | 'declined' | 'withdrawn';
export interface IntroX { id: string; status: IntroStatus; pitch: string; createdAt: string; role: { title: string; company: string } | null; card: IntroCard | null }
export interface IntroSummary { pendingIntros: number; pendingIntroIds: string[]; latest: { id: string; company: string; roleTitle: string; createdAt: string } | null }

// ---- mock interview ----
export interface MockSignal { key: string; label: string; points: number; max: number; note: string }
export interface MockFeedbackX {
  score: number; strengths: string[]; improvements: string[]; tip: string;
  engine: 'llm' | 'heuristic'; label?: string; signals?: MockSignal[];
}

// ---- settings (docs/API-SETTINGS.md) ----
export interface UserSettings {
  version: number;
  autopilot: { enabled: boolean; tailorTop: number; checkLiveness: boolean; autoTrackSaved: boolean };
  notifications: {
    digest: 'off' | 'daily' | 'weekly';
    minFit: 'Excellent' | 'Strong' | 'Good';
    channel: 'in-app' | 'email';
    quietHours: { enabled: boolean; start: string; end: string; timezone: string };
  };
  feed: { hideOlderThanDays: number | null; exploration: boolean; learnedRanking: boolean };
  hiring: { blindFirst: boolean };
}
export interface SettingsResponse { settings: UserSettings; meta: { emailAvailable: boolean; isAdmin: boolean; role: string } }
export type SettingsPatch = {
  autopilot?: Partial<UserSettings['autopilot']>;
  notifications?: Partial<Omit<UserSettings['notifications'], 'quietHours'>> & { quietHours?: Partial<UserSettings['notifications']['quietHours']> };
  feed?: Partial<UserSettings['feed']>;
};
export interface LearningInfo {
  enabled: boolean; active: boolean; reason: string; signalCount: number; usableSignals: number; minSignals: number; weight: number;
  topPositive: Array<{ skill: string; points: number }>;
  topNegative: Array<{ skill: string; points: number }>;
}
export type AdminSource = 'remotive' | 'arbeitnow' | 'jobicy' | 'boards';
export interface AdminSettings { enabledSources: AdminSource[]; scanEveryHours: number; demoMode: 'auto' | 'on' | 'off'; registrationOpen: boolean }
export interface AdminResponse {
  settings: AdminSettings;
  readOnly: {
    llm: { mode: string; provider: string; model: string; available: boolean; note: string; setBy: string };
    mail: { configured: boolean; delivery: string };
    boards: { total: number; byStatus: Record<string, number>; truncated: boolean };
  };
  appliesWhen: Record<string, string>;
}

export const toQuery = (params: Record<string, string | number | boolean | undefined | null>): string => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
};

export const candidateApi = {
  patchProfile: (b: ProfilePatch) => request<ProfilePatchResult>('PATCH', '/api/humpty/profile', b),
  cv: (text: string, apply: boolean, bullets?: string[]) => post<CvResult>('/api/humpty/cv', { text, apply, ...(bullets ? { bullets } : {}) }),
  tracker: () => get<{ items: TrackerItemX[] }>('/api/humpty/tracker'),
  saveTracker: (jobId: string, b: TrackerSave) => request<{ ok: true }>('PUT', `/api/humpty/tracker/${encodeURIComponent(jobId)}`, b),
  drafts: () => get<{ drafts: SavedDraft[] }>('/api/humpty/drafts'),
  deleteDraft: (id: string) => del<{ ok: true }>(`/api/humpty/drafts/${encodeURIComponent(id)}`),
  outreach: (jobId: string) => post<OutreachX>(`/api/humpty/jobs/${encodeURIComponent(jobId)}/outreach-draft`, {}),
  searchJobs: (params: Record<string, string | number | boolean | undefined | null>) => get<JobSearchResult>(`/api/humpty/jobs${toQuery(params)}`),
  job: (id: string) => get<{ item: FeedItemX; similar: Array<{ id: string; title: string; location: string }> }>(`/api/humpty/jobs/${encodeURIComponent(id)}`),
  liveness: (id: string) => get<Liveness>(`/api/jobs/${encodeURIComponent(id)}/liveness`),
  summary: () => get<IntroSummary>('/api/humpty/summary'),
  intros: () => get<{ intros: IntroX[] }>('/api/humpty/intros'),
  revokeIntro: (id: string) => post<{ ok: true; status: 'withdrawn'; message: string }>(`/api/humpty/intros/${id}/revoke`, {}),
  mockFeedback: (question: string, answer: string) => post<MockFeedbackX>('/api/humpty/mock/feedback', { question, answer }),
  settings: () => get<SettingsResponse>('/api/settings'),
  saveSettings: (b: SettingsPatch) => request<SettingsResponse>('PATCH', '/api/settings', b),
  learning: () => get<LearningInfo>('/api/settings/learning'),
  wipeLearning: () => del<{ ok: true; deleted: number }>('/api/settings/learning'),
  admin: () => get<AdminResponse>('/api/admin/settings'),
  saveAdmin: (b: Partial<AdminSettings>) => request<{ settings: AdminSettings }>('PATCH', '/api/admin/settings', b),
};
