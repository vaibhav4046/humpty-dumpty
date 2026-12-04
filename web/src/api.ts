import type {
  CandidateMatch, CandidateProfile, ChatEvent, ChatMessage, HiringBrief, Job, JobMatch, OutboxEmail, PipelineEntry, PublicJob, Role_, User,
} from '../../shared/types';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? `request failed (${res.status})`);
  return data as T;
}

const get = <T>(p: string): Promise<T> => request<T>('GET', p);
const post = <T>(p: string, b: unknown = {}): Promise<T> => request<T>('POST', p, b);
const put = <T>(p: string, b: unknown): Promise<T> => request<T>('PUT', p, b);
const del = <T>(p: string): Promise<T> => request<T>('DELETE', p);
/** For api.candidate.ts: same helpers, same errors. */
export { get, post, put, del };

/** POST and consume a text/event-stream of ChatEvents. */
export async function streamChat(path: string, body: unknown, onEvent: (e: ChatEvent) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    let msg = `chat failed (${res.status})`;
    try { msg = ((await res.json()) as { error?: string }).error ?? msg; } catch { /* keep default */ }
    throw new ApiError(res.status, msg);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const line = frame.split('\n').find((l) => l.startsWith('data:'));
      if (line) onEvent(JSON.parse(line.slice(5)) as ChatEvent);
    }
  }
}

export interface Health {
  ok: boolean;
  llm: { provider: string; model: string; available: boolean; note: string; mode?: 'auto' | 'ollama' | 'openai' | 'claude' | 'off'; reachable?: boolean | null; hosted?: boolean; preset?: string; warning?: string };
  embeddings: { model: string; available: boolean | null };
  mail?: { delivery: 'smtp' | 'local-outbox'; emailConfigured?: boolean; notice?: string };
  emailConfigured?: boolean;
  demoMode?: boolean;
  jobs: number;
  candidates: number;
}

export interface SalaryResult {
  benchmark: { n: number; currency: string; p25: number; median: number; p75: number; basis: string } | null;
  yours: { min: number; max: number | null; currency: string } | null;
}

export type VisaSignal = 'sponsors' | 'no_sponsor' | 'unknown';
export interface SalaryView { min: number; max: number; currency: string; estimated: boolean; n: number }
export interface FeedItem {
  job: Job; score: number; fit: JobMatch['fit']; reasons: string[]; gaps: string[]; take: string; visa: VisaSignal;
  salary: SalaryView | null; tracked: boolean; unseen: boolean; bucket: 'Today' | 'Yesterday' | 'This week' | 'Earlier';
  /** from outside the usual picks, mixed in because the Exploration setting is on */
  exploration?: boolean;
}
export interface PublicJobsPage { jobs: PublicJob[]; total: number; page: number; pageSize: number }
export interface InviteInfo { company: string; boardIds: string[] }
export interface CompanyCard {
  company: string; openRoles: number; titles: string[]; locations: string[]; topSkills: string[];
  medianPay: { value: number; currency: string } | null; bestScore: number; sponsors: boolean;
}
export interface HomeData {
  firstName: string; ready: boolean; newForYou: number; topPicks: FeedItem[]; askSponsorship: boolean;
  recentlyTracked: Array<{ job: Job; status: string; updatedAt: string }>; topCompanies: CompanyCard[];
}

export type BriefKey = 'role' | 'skills' | 'level' | 'where' | 'comp' | 'signals' | 'pitch';
export interface BriefQuestion { key: BriefKey; prompt: string; kind: 'text' | 'level' | 'where' | 'comp'; hint: string }
export type ShortlistItem = CandidateMatch & { take: string; unseen: boolean; visaNote: string | null };
export interface PayCheck { verdict: 'unknown' | 'below' | 'in' | 'above'; n: number; p25: number; p75: number; currency: string; message: string }
export interface DumptyHome {
  firstName: string;
  roles: Array<{ id: string; title: string; company: string; completeness: number; newCandidates: number; saved: number; hired: number; introsPending: number; introsAccepted: number; openQuestions: number }>;
  totals: { newCandidates: number; introsPending: number; introsAccepted: number };
}

export interface MockFeedback { score: number; strengths: string[]; improvements: string[]; tip: string; engine: 'llm' | 'heuristic' }
export type TrackerStatus = 'saved' | 'applied' | 'interviewing' | 'offer' | 'rejected';
export interface IntroForCandidate { id: string; status: 'requested' | 'accepted' | 'declined'; pitch: string; createdAt: string; role: { title: string; company: string } | null }
export interface FairnessReport { checked: number; maxScoreDifferenceWhenNamesShuffled: number; usedFields: string[]; neverUsed: string[]; blindMode: boolean; note: string }
export type RoleWithMeta = Role_ & { blind: boolean; pipelineCount?: number };
export type PipelineItem = PipelineEntry & { candidate: CandidateMatch };

export const api = {
  health: () => get<Health>('/api/health'),
  me: () => get<{ user: User | null }>('/api/me'),
  signup: (b: { email: string; name: string; password: string; role: 'candidate' | 'company' }) => post<{ user: User | null; checkEmail?: boolean; message?: string }>('/api/auth/signup', b),
  login: (b: { email: string; password: string }) => post<{ user: User }>('/api/auth/login', b),
  logout: () => post<{ ok: true }>('/api/auth/logout'),
  forgot: (email: string) => post<{ ok: true; message: string }>('/api/auth/forgot', { email }),
  reset: (token: string, password: string) => post<{ ok: true }>('/api/auth/reset', { token, password }),
  verify: (token: string) => post<{ ok: true }>('/api/auth/verify', { token }),
  resendVerification: () => post<{ ok: true; already?: boolean }>('/api/auth/resend-verification'),
  /** Signed out: ask for a new confirmation link. The answer is the same whether or not the address has an account. */
  resendConfirmation: (email: string) => post<{ ok: true; message: string }>('/api/auth/resend-verification', { email }),
  deleteAccount: (password: string) => request<{ ok: true }>('DELETE', '/api/me', { password }),
  changePassword: (current: string, next: string) => post<{ ok: true }>('/api/me/password', { current, next }),
  outbox: () => get<{ emails: OutboxEmail[] }>('/api/outbox'),
  /** Guest-safe: open roles from employers' own boards and direct listings. */
  publicJobs: (q = '', page = 1) => get<PublicJobsPage>(`/api/public/jobs?page=${page}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  invite: (token: string) => get<InviteInfo>(`/api/public/invites/${encodeURIComponent(token)}`),
  scanJobs: () => post<{ results: Array<{ source: string; fetched: number; added: number; error?: string }> }>('/api/jobs/scan'),

  humpty: {
    history: () => get<{ messages: ChatMessage[]; profile: CandidateProfile; networkOptIn: boolean }>('/api/humpty/history'),
    profile: () => get<{ profile: CandidateProfile; networkOptIn: boolean }>('/api/humpty/profile'),
    saveProfile: (b: Partial<CandidateProfile>) => put<{ profile: CandidateProfile }>('/api/humpty/profile', b),
    cv: (text: string, apply: boolean) => post<{ found: Array<{ field: string; value: string }>; applied: boolean; profile?: CandidateProfile }>('/api/humpty/cv', { text, apply }),
    setNetwork: (optIn: boolean) => post<{ networkOptIn: boolean }>('/api/humpty/network', { optIn }),
    matches: () => get<{ matches: Array<JobMatch & { tracked: boolean }>; ready: boolean }>('/api/humpty/matches'),
    vote: (jobId: string, vote: 1 | -1 | 0) => post<{ ok: true }>(`/api/humpty/jobs/${jobId}/vote`, { vote }),
    tracker: () => get<{ items: Array<{ id: string; job: Job; status: TrackerStatus; note: string; updatedAt: string }> }>('/api/humpty/tracker'),
    track: (jobId: string, status: TrackerStatus, note?: string) => put<{ ok: true }>(`/api/humpty/tracker/${jobId}`, { status, note }),
    untrack: (jobId: string) => del<{ ok: true }>(`/api/humpty/tracker/${jobId}`),
    intros: () => get<{ intros: IntroForCandidate[] }>('/api/humpty/intros'),
    decideIntro: (id: string, accept: boolean) => post<{ ok: true }>(`/api/humpty/intros/${id}/decide`, { accept }),
    mockQuestion: (jobId: string | undefined, n: number) => post<{ question: string; job: { id: string; title: string; company: string } | null }>('/api/humpty/mock/question', { jobId, n }),
    mockFeedback: (question: string, answer: string) => post<MockFeedback>('/api/humpty/mock/feedback', { question, answer }),
    salary: () => get<SalaryResult>('/api/humpty/salary'),
    digest: () => post<{ sent: number }>('/api/humpty/digest'),
    home: () => get<HomeData>('/api/humpty/home'),
    feed: () => get<{ ready: boolean; top: FeedItem[]; recent: FeedItem[]; unseen: number; hiddenForVisa: number; needsSponsorship: boolean | null }>('/api/humpty/feed'),
    job: (id: string) => get<{ item: FeedItem; similar: Array<{ id: string; title: string; location: string }> }>(`/api/humpty/jobs/${id}`),
    interest: (id: string) => post<{ status: 'requested' | 'accepted' | 'declined'; company: string }>(`/api/humpty/jobs/${id}/interest`),
    markSeen: (id: string) => post<{ ok: true }>(`/api/humpty/jobs/${id}/seen`),
    companies: () => get<{ companies: CompanyCard[]; ready: boolean }>('/api/humpty/companies'),
  },

  dumpty: {
    roles: () => get<{ roles: RoleWithMeta[] }>('/api/dumpty/roles'),
    createRole: (title: string, company: string) => post<{ role: RoleWithMeta }>('/api/dumpty/roles', { title, company }),
    role: (id: string) => get<{ role: RoleWithMeta }>(`/api/dumpty/roles/${id}`),
    history: (id: string) => get<{ messages: ChatMessage[]; role: RoleWithMeta }>(`/api/dumpty/roles/${id}/history`),
    setBlind: (id: string, blind: boolean) => request<{ blind: boolean }>('PATCH', `/api/dumpty/roles/${id}`, { blind }),
    setListed: (id: string, listed: boolean) => request<{ blind: boolean; listed: boolean }>('PATCH', `/api/dumpty/roles/${id}`, { listed }),
    saveBrief: (id: string, b: Partial<HiringBrief>) => put<{ brief: HiringBrief; version: number }>(`/api/dumpty/roles/${id}/brief`, b),
    versions: (id: string) => get<{ versions: Array<{ version: number; createdAt: string; brief: HiringBrief }> }>(`/api/dumpty/roles/${id}/brief/versions`),
    restore: (id: string, version: number) => post<{ brief: HiringBrief; version: number }>(`/api/dumpty/roles/${id}/brief/restore`, { version }),
    candidates: (id: string) => get<{ candidates: CandidateMatch[]; ready: boolean; blind: boolean }>(`/api/dumpty/roles/${id}/candidates`),
    save: (id: string, cid: string, note?: string) => post<{ ok: true }>(`/api/dumpty/roles/${id}/candidates/${cid}/save`, { note }),
    pass: (id: string, cid: string, note?: string) => post<{ ok: true }>(`/api/dumpty/roles/${id}/candidates/${cid}/pass`, { note }),
    intro: (id: string, cid: string) => post<{ intro: { status: string } }>(`/api/dumpty/roles/${id}/candidates/${cid}/intro`),
    pipeline: (id: string) => get<{ items: PipelineItem[] }>(`/api/dumpty/roles/${id}/pipeline`),
    setStage: (id: string, cid: string, stage: PipelineEntry['stage'], note?: string) => put<{ entry: PipelineEntry }>(`/api/dumpty/roles/${id}/pipeline/${cid}`, { stage, note }),
    home: () => get<DumptyHome>('/api/dumpty/home'),
    questions: (id: string) => get<{ questions: BriefQuestion[]; completeness: number }>(`/api/dumpty/roles/${id}/questions`),
    answerQuestion: (id: string, key: BriefKey, value: Record<string, unknown>) => post<{ brief: HiringBrief; version: number; questions: BriefQuestion[] }>(`/api/dumpty/roles/${id}/questions/${key}/answer`, value),
    skipQuestion: (id: string, key: BriefKey) => post<{ questions: BriefQuestion[]; completeness: number }>(`/api/dumpty/roles/${id}/questions/${key}/skip`),
    shortlist: (id: string) => get<{ candidates: ShortlistItem[]; unseen: number; ready: boolean; blind: boolean; pay: PayCheck }>(`/api/dumpty/roles/${id}/shortlist`),
    markSeen: (id: string, cid: string) => post<{ ok: true }>(`/api/dumpty/roles/${id}/candidates/${cid}/seen`),
    exclude: (id: string, names: string[]) => post<{ excluded: number }>(`/api/dumpty/roles/${id}/exclude`, { names }),
    digest: (id: string) => post<{ sent: number }>(`/api/dumpty/roles/${id}/digest`),
    fairness: (id: string) => get<FairnessReport>(`/api/dumpty/roles/${id}/fairness`),
    webhooks: () => get<{ webhooks: Array<{ id: string; url: string; created_at: string }> }>('/api/dumpty/webhooks'),
    addWebhook: (url: string) => post<{ id: string; secret: string; note: string }>('/api/dumpty/webhooks', { url }),
    delWebhook: (id: string) => del<{ ok: true }>(`/api/dumpty/webhooks/${id}`),
  },
};
