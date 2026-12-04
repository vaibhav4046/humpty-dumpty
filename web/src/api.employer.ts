// Employer-side API calls added after the first release: bring-your-roles (detect, adopt, claim), the pipeline board,
// role settings and per-user settings. Shapes follow docs/API-MATCHING.md, docs/API-SETTINGS.md and server/src/routes/supply.ts.
import type { CandidateMatch, HiringBrief, PipelineStage } from '../../shared/types';
import { request } from './api';
import type { OutboxEmail } from '../../shared/types';

// ---------- bring your roles ----------

export type DetectResult =
  | { found: false; note: string }
  | { found: true; provider: string; token: string; supported: false; note: string }
  | { found: true; provider: string; token: string; supported: true; live: false; note: string }
  | { found: true; provider: string; token: string; supported: true; live: true; via: 'url' | 'careers-page' | 'none'; domain: string | null; company: string; openRoles: number; truncated: boolean; titles: string[]; message: string };

export type LiveDetect = Extract<DetectResult, { live: true }>;
export const isLiveDetect = (d: DetectResult): d is LiveDetect => d.found && 'live' in d && d.live === true;

/** Company row as the server stores it (snake_case). */
export interface CompanyRow { id: string; domain: string; name: string; board_id: string | null; claimed_by: string | null; claimed_at: string | null }
export interface AdoptResult { company: CompanyRow; board: { id: string; provider: string; token: string }; scan: { source: string; fetched: number; added: number; removed: number; error?: string; truncated?: boolean } }
export interface ClaimStart { company: CompanyRow; status: 'pending' | 'verified'; proof: string; howTo: string[] }
export interface ClaimResult { verified: boolean; method: 'dns' | 'file' | null; company: CompanyRow }
export interface PublicRole { id: string; title: string; company: string; location: string; remote: string; sourceUrl: string; sourceLabel: string; claimed: boolean }

// ---------- pipeline ----------

export type BoardItem = { id: string; roleId: string; candidateId: string; stage: PipelineStage; note: string; updatedAt: string; candidate: CandidateMatch };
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
  rolesOf: (company: string) => request<{ jobs: PublicRole[]; total: number }>('GET', `/api/public/jobs?q=${encodeURIComponent(company)}`),

  board: (roleId: string) => request<BoardData>('GET', `/api/dumpty/roles/${roleId}/pipeline/board`),
  move: (roleId: string, candidateId: string, stage: PipelineStage, note?: string) =>
    request<{ entry: { stage: PipelineStage; note: string }; board: BoardData }>('PUT', `/api/dumpty/roles/${roleId}/pipeline/${candidateId}`, { stage, note }),

  setRoleFlags: (roleId: string, patch: { blind?: boolean; listed?: boolean; schedulingUrl?: string | null }) => request<RoleFlags>('PATCH', `/api/dumpty/roles/${roleId}`, patch),
  setBrief: (roleId: string, patch: Partial<HiringBrief>) => request<{ brief: HiringBrief; version: number }>('PUT', `/api/dumpty/roles/${roleId}/brief`, patch),

  outbox: () => request<{ emails: OutboxEmail[] }>('GET', '/api/outbox'),
  settings: () => request<SettingsResponse>('GET', '/api/settings'),
  patchSettings: (patch: { notifications?: Partial<Omit<UserSettings['notifications'], 'quietHours'>> }) => request<SettingsResponse>('PATCH', '/api/settings', patch),
};
