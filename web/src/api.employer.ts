// Employer-side API calls added after the first release: bring-your-roles (detect, adopt, claim), the pipeline board,
// role settings and per-user settings. Shapes follow docs/API-MATCHING.md, docs/API-SETTINGS.md and server/src/routes/supply.ts.
import type { CandidateMatch, HiringBrief, PipelineStage, PublicJob } from '../../shared/types';
import { request } from './api';
import type { FunnelData } from './pages/dumpty/employerLogic';

// ---------- bring your roles ----------

export type DetectResult =
  | { found: false; note: string }
  | { found: true; provider: string; token: string; supported: false; note: string }
  | { found: true; provider: string; token: string; supported: true; live: false; note: string }
  | { found: true; provider: string; token: string; supported: true; live: true; via: 'url' | 'careers-page' | 'none'; domain: string | null; company: string; openRoles: number; truncated: boolean; titles: string[]; roles?: DetectedRole[]; message: string };

export interface DetectedRole { title: string; location: string }
export type LiveDetect = Extract<DetectResult, { live: true }>;
export const isLiveDetect = (d: DetectResult): d is LiveDetect => d.found && 'live' in d && d.live === true;

/** Company row as the server stores it (snake_case). */
export interface CompanyRow { id: string; domain: string; name: string; board_id: string | null; claimed_by: string | null; claimed_at: string | null }
export interface AdoptResult { company: CompanyRow; board: { id: string; provider: string; token: string }; scan: { source: string; fetched: number; added: number; removed: number; error?: string; truncated?: boolean } }
export interface ClaimStart { company: CompanyRow; status: 'pending' | 'verified'; proof: string; howTo: string[] }
/** On a miss the server may say why: `reason` (dns_timeout, timeout) and a `note` written for the employer. */
export interface ClaimResult { verified: boolean; method: 'dns' | 'file' | null; company: CompanyRow; reason?: string; note?: string }
/** One of the employer's companies from GET /api/dumpty/companies. */
export interface EmployerCompany {
  /** the company row id, when the server sends it; without it the claim step re-adopts the board to learn it */
  id?: string;
  name: string; domain: string; claimed: boolean;
  boards: Array<{ id: string; provider: string; token: string; status: string; jobCount: number }>;
  roleCount: number; roles: Array<{ id: string; title: string }>; jobCount: number;
}

// ---------- pipeline ----------

/** What the candidate agreed to share, present once the intro is accepted. `simulated` marks a demo person with no real inbox. */
export interface IntroContact { name: string; email: string; simulated: boolean; schedulingUrl: string | null }
/** moves: the stages the server allows for this entry now (its own included) */
export type BoardItem = { id: string; roleId: string; candidateId: string; stage: PipelineStage; note: string; updatedAt: string; candidate: CandidateMatch; contact?: IntroContact | null; moves?: PipelineStage[] };
export interface BoardData { stages: Record<PipelineStage, BoardItem[]>; counts: Record<PipelineStage, number>; total: number; blind: boolean }

// ---------- settings ----------

export interface UserSettings {
  autopilot: { enabled: boolean };
  notifications: { digest: 'off' | 'daily' | 'weekly'; minFit: 'Excellent' | 'Strong' | 'Good'; channel: 'in-app' | 'email'; quietHours: { enabled: boolean; start: string; end: string; timezone: string } };
  hiring: { blindFirst: boolean };
}
export interface SettingsResponse { settings: UserSettings; meta: { emailAvailable: boolean; isAdmin: boolean; role: string } }

export interface RoleFlags { blind: boolean; listed: boolean; schedulingUrl: string }

export const employerApi = {
  detect: (url: string) => request<DetectResult>('POST', '/api/boards/detect', { url }),
  adopt: (b: { provider: string; token: string; domain: string }) => request<AdoptResult>('POST', '/api/boards/adopt', b),
  startClaim: (companyId: string) => request<ClaimStart>('POST', `/api/companies/${companyId}/claim`, {}),
  verifyClaim: (companyId: string) => request<ClaimResult>('POST', `/api/companies/${companyId}/claim/verify`, {}),
  companies: () => request<{ companies: EmployerCompany[] }>('GET', '/api/dumpty/companies'),
  rolesOf: (company: string) => request<{ jobs: PublicJob[]; total: number }>('GET', `/api/public/jobs?q=${encodeURIComponent(company)}`),

  board: (roleId: string) => request<BoardData>('GET', `/api/dumpty/roles/${roleId}/pipeline/board`),
  /** candidateNote is passed on to the candidate when they are archived or hired; note stays private */
  move: (roleId: string, candidateId: string, stage: PipelineStage, note?: string, candidateNote?: string) =>
    request<{ entry: { stage: PipelineStage; note: string }; notified?: boolean; board: BoardData }>('PUT', `/api/dumpty/roles/${roleId}/pipeline/${candidateId}`, { stage, note, ...(candidateNote ? { candidateNote } : {}) }),
  funnel: (roleId: string) => request<FunnelData>('GET', `/api/dumpty/roles/${roleId}/funnel`),
  roleFromText: (b: { text: string; company?: string; companyId?: string; title?: string }) => request<{ role: { id: string }; brief: HiringBrief }>('POST', '/api/dumpty/roles/from-text', b),
  roleFromJob: (jobId: string) => request<{ role: { id: string }; brief: HiringBrief }>('POST', `/api/dumpty/roles/from-job/${encodeURIComponent(jobId)}`, {}),

  setRoleFlags: (roleId: string, patch: { blind?: boolean; listed?: boolean; schedulingUrl?: string | null }) => request<RoleFlags>('PATCH', `/api/dumpty/roles/${roleId}`, patch),
  setBrief: (roleId: string, patch: Partial<HiringBrief>) => request<{ brief: HiringBrief; version: number }>('PUT', `/api/dumpty/roles/${roleId}/brief`, patch),

  settings: () => request<SettingsResponse>('GET', '/api/settings'),
  patchSettings: (patch: { notifications?: Partial<Omit<UserSettings['notifications'], 'quietHours'>> }) => request<SettingsResponse>('PATCH', '/api/settings', patch),
};
