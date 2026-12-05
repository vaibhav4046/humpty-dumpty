import { createHash } from 'node:crypto';
import { config } from './config.ts';
import { guardedFetch, isLinkLocalOrMetadata } from './netguard.ts';

/**
 * Which model a call goes to. `source: 'operator'` (or no target at all) is the server's own configuration, unchanged. A `'user'` target
 * is someone's own key (userllm.ts llmFor): its text is always redacted, and a custom base URL is fetched through guardedFetch.
 */
export interface LlmTarget {
  kind: 'claude' | 'openai' | 'ollama' | 'off';
  baseUrl: string;
  model: string;
  apiKey?: string;
  source: 'user' | 'operator';
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmStatus {
  /** 'ollama' | 'openai' | 'claude' | 'off' | 'none' (auto mode, nothing usable) */
  provider: string;
  model: string;
  /** true when the brain can use the model right now */
  available: boolean;
  checkedAt: number;
  note: string;
  /** configured HD_LLM mode */
  mode: 'auto' | 'ollama' | 'openai' | 'claude' | 'off';
  /** did the model server answer the last probe? null = not probed or probe skipped */
  reachable: boolean | null;
  /** chat text leaves this machine for a third party (a preset or a non-local host) */
  hosted: boolean;
  preset: string;
  /** one-line privacy warning for hosted endpoints, empty otherwise */
  warning: string;
}

// ---------------------------------------------------------------------------------------------
// Presets. ponytail: vendor base URLs, paths, model ids and free-tier limits CHANGE. They were read
// from docs/research/supply-and-autonomy.md (C.1, C.2, dated 2026-12-04) and some are marked unverified
// there; re-check each vendor page before relying on one. Nothing here was exercised against a real key.
// ---------------------------------------------------------------------------------------------
export interface Preset {
  base: string;
  chatPath: string;
  modelsPath: string;
  /** default model id when HD_LLM_MODEL is unset; '' = the operator must choose */
  model: string;
  warning: string;
  /** operator must set HD_LLM_ACK_PRIVACY=1 before this preset is used */
  needsAck?: boolean;
}

export const PRESETS: Record<string, Preset> = {
  groq: {
    base: 'https://api.groq.com/openai', chatPath: '/v1/chat/completions', modelsPath: '/v1/models',
    model: 'llama-3.1-8b-instant', // third-party source only (research C.2): re-check
    warning: 'Groq preset: chat text is sent to Groq, a third party; read their data terms before using real candidates.',
  },
  openrouter: {
    base: 'https://openrouter.ai/api', chatPath: '/v1/chat/completions', modelsPath: '/v1/models', // base URL unverified in research
    model: '',
    warning: 'OpenRouter preset: chat text is sent to OpenRouter and the upstream model host, whose logging varies; free models are rate limited.',
  },
  gemini: {
    base: 'https://generativelanguage.googleapis.com/v1beta/openai', chatPath: '/chat/completions', modelsPath: '/models',
    model: '',
    needsAck: true,
    warning: 'Gemini free tier: Google may use prompts to improve its products and have humans review them, forbids personal or sensitive data, and may not be offered to users in the EEA, UK or Switzerland. Not for a public candidate-facing instance.',
  },
  cerebras: {
    base: 'https://api.cerebras.ai', chatPath: '/v1/chat/completions', modelsPath: '/v1/models', // base URL unverified in research
    model: '',
    warning: 'Cerebras preset: chat text is sent to Cerebras, a third party; the free offer was trial credits, not a standing tier.',
  },
};

// ---------------------------------------------------------------------------------------------
// URL handling (research D3: HD_LLM_URL=.../v1 produced /v1/v1/chat/completions)
// ---------------------------------------------------------------------------------------------
const segs = (s: string): string[] => s.split('/').filter(Boolean);

/**
 * Join a server base URL and an endpoint path without duplicating shared segments:
 * `https://x/v1` + `/v1/chat/completions`, `https://x/openai/v1` + `/v1/chat/completions` and a base that
 * already ends with the full endpoint all give a single, correct URL.
 */
export function joinUrl(base: string, path: string): string {
  const raw = base.trim().replace(/\/+$/, '');
  const want = segs(path);
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return `${raw}/${want.join('/')}`;
  }
  const have = segs(u.pathname);
  for (let k = Math.min(have.length, want.length); k > 0; k--) {
    if (have.slice(-k).join('/') === want.slice(0, k).join('/')) return `${u.origin}/${[...have, ...want.slice(k)].join('/')}`;
  }
  return `${u.origin}/${[...have, ...want].join('/')}`;
}

/** Ollama's native API lives at the root; tolerate a pasted `/v1` or `/api` suffix. */
export function ollamaBase(url: string): string {
  return url.trim().replace(/\/+$/, '').replace(/\/(?:v1|api)$/, '');
}

const isPrivateHost = (h: string): boolean =>
  h === 'localhost' || h === '::1' || h === '[::1]' || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /\.(local|internal|lan)$/i.test(h);

// ---------------------------------------------------------------------------------------------
// Endpoint resolution (computed from `config` on every use, so a restart is the only config change needed)
// ---------------------------------------------------------------------------------------------
interface Endpoint {
  kind: 'ollama' | 'openai' | 'claude';
  chatUrl: string;
  /** '' = no probe */
  modelsUrl: string;
  model: string;
  hosted: boolean;
  preset: string;
  warning: string;
  /** a user's own key (operator endpoints use HD_LLM_KEY / the SDK's environment) */
  apiKey?: string;
  /** user-chosen URL: connect only to public addresses (netguard) */
  guarded?: boolean;
}

/** A user's own model as an Endpoint. Always counted as hosted, so chat text is redacted before it leaves. */
function userEndpoint(t: LlmTarget): Endpoint {
  const common = { model: t.model, hosted: true, preset: 'user', apiKey: t.apiKey, modelsUrl: '' };
  if (t.kind === 'claude') return { ...common, kind: 'claude', chatUrl: '', warning: 'Your own Claude key: chat text goes to Anthropic.' };
  return { ...common, kind: 'openai', chatUrl: joinUrl(t.baseUrl, '/chat/completions'), guarded: true, warning: 'Your own model: chat text goes to the provider you chose.' };
}

const ollamaEndpoint = (url: string): Endpoint => {
  const base = ollamaBase(url);
  return { kind: 'ollama', chatUrl: `${base}/api/chat`, modelsUrl: `${base}/api/tags`, model: config.llmModel, hosted: false, preset: '', warning: '' };
};

/** `needExplicit`: auto mode only counts an OpenAI-compatible endpoint the operator actually configured. */
function openaiEndpoint(needExplicit: boolean): { ep?: Endpoint; problem?: string } {
  const presetName = config.llmPreset;
  const preset = presetName ? PRESETS[presetName] : undefined;
  if (presetName && !preset) return { problem: `unknown HD_LLM_PRESET "${presetName}" (use ${Object.keys(PRESETS).join('|')})` };
  if (needExplicit && !config.llmUrlSet && !preset) return { problem: 'no HD_LLM_URL or HD_LLM_PRESET set' };
  const base = config.llmUrlSet ? config.llmBaseUrl : preset?.base ?? config.llmBaseUrl;
  let host = '';
  try { host = new URL(base).hostname; } catch { return { problem: `HD_LLM_URL is not a valid URL` }; }
  const model = config.llmModelSet ? config.llmModel : preset ? preset.model : config.llmModel;
  if (preset && !config.llmApiKey) return { problem: `preset ${presetName} needs HD_LLM_KEY` };
  if (!model) return { problem: `preset ${presetName} needs HD_LLM_MODEL (no default model is assumed)` };
  const google = presetName === 'gemini' || /(^|\.)googleapis\.com$/i.test(host);
  if (google && !config.llmAckPrivacy) {
    return { problem: 'Gemini free tier forbids personal data and EEA/UK/CH users: set HD_LLM_ACK_PRIVACY=1 to use it anyway' };
  }
  const chatPath = config.llmChatPath || preset?.chatPath || '/v1/chat/completions';
  const modelsPath = config.llmModelsPath !== undefined ? config.llmModelsPath : preset?.modelsPath ?? '/v1/models';
  const hosted = !!preset || google || !isPrivateHost(host);
  return {
    ep: {
      kind: 'openai', chatUrl: joinUrl(base, chatPath), modelsUrl: modelsPath ? joinUrl(base, modelsPath) : '', model, hosted, preset: presetName,
      warning: preset?.warning ?? (hosted ? `Chat text is sent to ${host}, a third party; make sure their data terms suit candidate data.` : ''),
    },
  };
}

export const claudeKeySet = (): boolean => !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
const claudeEndpoint = (): Endpoint => ({
  kind: 'claude', chatUrl: '', modelsUrl: '', model: config.claudeModel, hosted: true, preset: 'claude',
  warning: 'Claude: chat text is sent to Anthropic, a third party; emails, phone numbers and links are redacted first.',
});

/** What the server will talk to right now, or null (rules brain). */
function currentEndpoint(): Endpoint | null {
  switch (config.llmProvider) {
    case 'off': return null;
    case 'ollama': return ollamaEndpoint(config.llmBaseUrl);
    case 'openai': return openaiEndpoint(false).ep ?? null;
    case 'claude': return claudeKeySet() ? claudeEndpoint() : null;
    default: return autoActive;
  }
}

let autoActive: Endpoint | null = null;

/** Lines the server should log at startup about the hosted/privacy configuration. */
export function startupWarnings(): string[] {
  const out: string[] = [];
  if (config.llmProvider === 'off') return out;
  const presetName = config.llmPreset;
  if (presetName && PRESETS[presetName]) out.push(`llm privacy: ${PRESETS[presetName].warning}`);
  if (config.llmProvider !== 'ollama') {
    const { ep, problem } = openaiEndpoint(config.llmProvider === 'auto');
    if (ep?.hosted && !presetName) out.push(`llm privacy: ${ep.warning}`);
    if (!ep && problem && (presetName || config.llmUrlSet)) out.push(`llm: hosted endpoint disabled: ${problem}`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Privacy guard: chat text is scrubbed of contact details before it goes to a hosted provider.
// Best effort (regex, not NER): emails, links, phone numbers and "my name is X". Local models get text unchanged.
// ---------------------------------------------------------------------------------------------
const NAME_WORD = "\\p{Lu}[\\p{L}'-]+";
export function redactForHosted(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/https?:\/\/\S+|www\.\S+|(?:linkedin|github)\.com\/\S+/gi, '[link]')
    // phone-like digit runs; pay ranges ("80000-95000") and year ranges are not phones
    .replace(/(?<![£$€\d.,])\+?\d[\d\s().-]{7,}\d/g, (m) => {
      const digits = m.replace(/\D/g, '').length;
      return digits < 9 || digits > 15 || /^\d{4,7}\s*[-–—]\s*\d{4,7}$/.test(m.trim()) ? m : '[phone]';
    })
    .replace(new RegExp(`\\b([Mm]y name is|[Cc]all me|[Ii] am called)\\s+${NAME_WORD}(?:\\s+${NAME_WORD}){0,2}`, 'gu'), '$1 [name]');
}

const redactMessages = (ms: LlmMessage[]): LlmMessage[] => ms.map((m) => ({ ...m, content: redactForHosted(m.content) }));

// ---------------------------------------------------------------------------------------------
// Status and probing
// ---------------------------------------------------------------------------------------------
const initialStatus = (): LlmStatus => ({
  provider: config.llmProvider === 'auto' ? 'none' : config.llmProvider, model: config.llmModel, available: false, checkedAt: 0, note: 'unchecked',
  mode: config.llmProvider, reachable: null, hosted: false, preset: '', warning: '',
});
let status: LlmStatus = initialStatus();
let warm = config.llmProvider === 'openai';

export function getLlmStatus(): LlmStatus {
  return status;
}

/** Background re-probe interval for the server (auto mode picks up an Ollama started later without a restart). */
export const REPROBE_MS = 5 * 60_000;

async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

function headers(key = config.llmApiKey): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (key) h.authorization = `Bearer ${key}`;
  return h;
}

interface ProbeResult { reachable: boolean | null; available: boolean; note: string }

async function probeEndpoint(ep: Endpoint, ms: number): Promise<ProbeResult> {
  if (ep.kind === 'claude') return probeClaude(ep, ms);
  if (!ep.modelsUrl) return { reachable: null, available: true, note: 'ok (probe skipped: HD_LLM_MODELS_PATH is empty)' };
  try {
    const res = await fetchWithTimeout(ep.modelsUrl, { headers: headers() }, ms);
    if (!res.ok) return { reachable: true, available: false, note: `HTTP ${res.status} from model server${res.status === 401 || res.status === 403 ? ' (check HD_LLM_KEY)' : ''}` };
    const body = (await res.json()) as { models?: Array<{ name: string }>; data?: Array<{ id: string }> };
    const names = (body.models?.map((m) => m.name) ?? body.data?.map((m) => m.id) ?? []) as string[];
    if (ep.kind === 'openai') return { reachable: true, available: true, note: 'ok' };
    const has = names.some((n) => n === ep.model || n.startsWith(ep.model.split(':')[0]));
    return { reachable: true, available: has, note: has ? 'ok' : `model ${ep.model} not found on server (have: ${names.slice(0, 5).join(', ')})` };
  } catch (e) {
    return { reachable: false, available: false, note: `unreachable: ${e instanceof Error ? e.message : String(e)}` };
  }
}

function publish(ep: Endpoint | null, r: ProbeResult, note: string): LlmStatus {
  const prev = status;
  const provider = ep?.kind ?? (config.llmProvider === 'auto' ? 'none' : config.llmProvider);
  if (ep?.kind === 'openai' || ep?.kind === 'claude') warm = true;
  else if (!ep || prev.provider !== 'ollama') warm = false;
  status = {
    provider, model: ep?.model ?? config.llmModel, available: !!ep && r.available, checkedAt: Date.now(), note,
    mode: config.llmProvider, reachable: r.reachable, hosted: !!ep?.hosted, preset: ep?.preset ?? config.llmPreset, warning: ep?.warning ?? '',
  };
  return status;
}

/**
 * Probe the configured model server(s). Safe to call repeatedly.
 * `maxAgeMs` > 0 returns the cached status when it is a recent success, so a background timer can run often and
 * only hit a healthy provider every few minutes while still retrying an unavailable one quickly.
 */
export async function probeLlm(maxAgeMs = 0): Promise<LlmStatus> {
  if (maxAgeMs > 0 && status.available && Date.now() - status.checkedAt < maxAgeMs) return status;
  const mode = config.llmProvider;
  if (mode === 'off') {
    autoActive = null;
    return publish(null, { reachable: null, available: false, note: 'LLM disabled (HD_LLM=off): offline brain in use' }, 'LLM disabled (HD_LLM=off): offline brain in use');
  }
  if (mode === 'ollama') {
    const ep = ollamaEndpoint(config.llmBaseUrl);
    const r = await probeEndpoint(ep, 2500);
    return publish(ep, r, r.note);
  }
  if (mode === 'openai') {
    const { ep, problem } = openaiEndpoint(false);
    if (!ep) return publish(null, { reachable: null, available: false, note: problem ?? 'not configured' }, problem ?? 'not configured');
    const r = await probeEndpoint(ep, 2500);
    return publish(ep, r, r.note);
  }
  if (mode === 'claude') {
    const need = 'HD_LLM=claude needs ANTHROPIC_API_KEY in the environment';
    if (!claudeKeySet()) return publish(null, { reachable: null, available: false, note: need }, need);
    const ep = claudeEndpoint();
    const r = await probeEndpoint(ep, 6000);
    return publish(ep, r, r.note);
  }
  // auto: Claude when the operator put a key in the environment, else local Ollama first
  if (claudeKeySet()) {
    const ep = claudeEndpoint();
    const r = await probeEndpoint(ep, 6000);
    if (r.available) { autoActive = ep; return publish(ep, r, r.note); }
  }
  // local Ollama first (short timeout), then a configured OpenAI-compatible endpoint, else the rules brain
  const local = ollamaEndpoint(config.ollamaUrl);
  const lp = await probeEndpoint(local, 1200);
  if (lp.available) { autoActive = local; return publish(local, lp, lp.note); }
  const { ep: hosted, problem } = openaiEndpoint(true);
  let hp: ProbeResult | null = null;
  if (hosted) {
    hp = await probeEndpoint(hosted, 2500);
    if (hp.available) { autoActive = hosted; return publish(hosted, hp, hp.note); }
  }
  if (lp.reachable) { autoActive = local; return publish(local, lp, lp.note); } // Ollama is up but the model is missing
  autoActive = null;
  const why = hp ? `hosted endpoint: ${hp.note}` : problem && (config.llmUrlSet || config.llmPreset) ? problem : 'set HD_LLM_URL or start Ollama to use a model';
  const note = `no model server: no Ollama at ${ollamaBase(config.ollamaUrl)} (${lp.note}); ${why}. Rules brain in use`;
  return publish(null, { reachable: hp?.reachable ?? false, available: false, note }, note);
}

/** True only when the model server answers AND the model is loaded (cold loads can take minutes on small GPUs). */
export function llmReady(): boolean {
  return status.available && warm;
}

/** llmReady() for a target: a person's own model is tried whenever it is set (a failure falls back to the rules brain per call). */
export function llmReadyFor(t?: LlmTarget): boolean {
  return t?.source === 'user' ? t.kind !== 'off' : llmReady();
}

export function llmWarm(): boolean {
  return warm;
}

/** Load the model into memory in the background so first user turns are fast. Safe to call repeatedly. */
export async function warmUp(): Promise<void> {
  if (!status.available || warm) return;
  try {
    await completeChat([{ role: 'user', content: 'Say ok.' }], { maxTokens: 4, timeoutMs: 600_000, firstTokenMs: 600_000 });
    warm = true;
    status = { ...status, note: 'ok (model warm)' };
  } catch (e) {
    status = { ...status, note: `warm-up failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

interface ChatOpts {
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  timeoutMs?: number;
  /** abort if no token arrives in this long (default 12s once warm) */
  firstTokenMs?: number;
  /** whose model to use; default (undefined or source 'operator') = the server's own configuration */
  target?: LlmTarget;
}

/** Stream tokens from the model. Throws on transport error/timeouts (caller falls back to the offline brain). */
export async function* streamChat(messages: LlmMessage[], opts: ChatOpts = {}): AsyncGenerator<string> {
  const t = opts.target;
  const ep = t?.source === 'user' ? (t.kind === 'off' ? null : userEndpoint(t)) : currentEndpoint();
  if (!ep) throw new Error('no llm endpoint available');
  const post = ep.guarded
    ? (url: string, init: RequestInit) => guardedFetch(url, { ...init, guard: config.allowPrivateLlm ? { isPrivate: isLinkLocalOrMetadata } : {} })
    : fetch;
  const sent = ep.hosted ? redactMessages(messages) : messages;
  const ctl = new AbortController();
  const overall = setTimeout(() => ctl.abort(new Error('llm timeout')), opts.timeoutMs ?? config.llmTimeoutMs);
  let firstTimer: NodeJS.Timeout | undefined = setTimeout(() => ctl.abort(new Error('first token timeout')), opts.firstTokenMs ?? 12_000);
  const gotToken = (): void => {
    if (firstTimer) { clearTimeout(firstTimer); firstTimer = undefined; }
  };
  try {
    if (ep.kind === 'claude') {
      for await (const t of streamClaude(ep, sent, opts, ctl.signal, gotToken)) yield t;
      return;
    }
    const ollama = ep.kind === 'ollama';
    const res = await post(ep.chatUrl, {
      method: 'POST',
      headers: ep.apiKey ? headers(ep.apiKey) : headers(),
      signal: ctl.signal,
      body: JSON.stringify(
        ollama
          ? {
              model: ep.model, messages: sent, stream: true, think: false, keep_alive: '60m',
              ...(opts.json ? { format: 'json' } : {}),
              options: { temperature: opts.temperature ?? 0.6, num_predict: opts.maxTokens ?? 400 },
            }
          : {
              model: ep.model, messages: sent, stream: true, temperature: opts.temperature ?? 0.6, max_tokens: opts.maxTokens ?? 400,
              ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
            },
      ),
    });
    if (!res.ok || !res.body) throw new Error(`${ollama ? 'ollama' : 'openai'} HTTP ${res.status}`);
    const src = ollama
      ? readNdjson(res.body, (o) => (o as { message?: { content?: string } }).message?.content ?? '')
      : readSse(res.body);
    for await (const t of src) {
      gotToken();
      yield t;
    }
  } finally {
    clearTimeout(overall);
    gotToken();
  }
}

export async function completeChat(messages: LlmMessage[], opts: ChatOpts = {}): Promise<string> {
  let out = '';
  for await (const t of streamChat(messages, opts)) out += t;
  return out.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

export async function completeJson<T>(messages: LlmMessage[], opts: ChatOpts = {}): Promise<T | null> {
  try {
    const raw = await completeChat(messages, { temperature: 0.1, maxTokens: 600, ...opts, json: true });
    const m = raw.match(/\{[\s\S]*\}/);
    return m ? (JSON.parse(m[0]) as T) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Claude (official SDK, loaded only when used)
// ---------------------------------------------------------------------------------------------
type ClaudeSdk = typeof import('@anthropic-ai/sdk');
let claudeClient: InstanceType<ClaudeSdk['default']> | null = null;
/** tests swap this for a fake client */
export const claudeHooks: { client: unknown } = { client: null };

/** Clients for people's own keys, keyed by the key's sha-256 (the key itself is never a map key or logged). Oldest dropped first. */
const userClients = new Map<string, InstanceType<ClaudeSdk['default']>>();
const USER_CLIENTS_MAX = 32;

async function claude(apiKey?: string): Promise<InstanceType<ClaudeSdk['default']>> {
  if (claudeHooks.client) return claudeHooks.client as InstanceType<ClaudeSdk['default']>;
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  if (!apiKey) {
    if (!claudeClient) claudeClient = new Anthropic(); // operator credentials come from the environment
    return claudeClient;
  }
  const id = createHash('sha256').update(apiKey).digest('hex');
  // authToken: null, so the operator's ANTHROPIC_AUTH_TOKEN is never sent along with someone else's key
  const c = userClients.get(id) ?? new Anthropic({ apiKey, authToken: null, maxRetries: 1 });
  userClients.delete(id);
  userClients.set(id, c);
  if (userClients.size > USER_CLIENTS_MAX) userClients.delete(userClients.keys().next().value as string);
  return c;
}

/** Server-side fallback exists for Opus 5.5 and Sonnet 5.5 only; Haiku 5.5 (and anything else) gets a plain request. */
export const claudeHasFallback = (model: string): boolean => /^claude-(opus|sonnet)-5-5/.test(model);

async function probeClaude(ep: Endpoint, ms: number): Promise<ProbeResult> {
  try {
    const client = await claude();
    await client.models.retrieve(ep.model, {}, { timeout: ms, maxRetries: 0 });
    return { reachable: true, available: true, note: 'ok' };
  } catch (e) {
    const code = (e as { status?: number }).status;
    if (code === 401 || code === 403) return { reachable: true, available: false, note: 'Claude rejected the key (check ANTHROPIC_API_KEY)' };
    if (code === 404) return { reachable: true, available: false, note: `Claude does not know model ${ep.model} (check HD_CLAUDE_MODEL)` };
    return { reachable: !!code, available: false, note: `Claude unreachable: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** System turns go to the top-level system field; the rest must start with a user turn. */
export function toClaudeMessages(messages: LlmMessage[], json: boolean): { system: string; messages: Array<{ role: 'user' | 'assistant'; content: string }> } {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content);
  if (json) system.push('Reply with one JSON object and nothing else: no prose, no code fence.');
  const rest = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  if (!rest.length || rest[0].role !== 'user') rest.unshift({ role: 'user', content: '(start)' });
  return { system: system.join('\n\n'), messages: rest };
}

async function* streamClaude(ep: Endpoint, messages: LlmMessage[], opts: ChatOpts, signal: AbortSignal, alive: () => void): AsyncGenerator<string> {
  const client = await claude(ep.apiKey);
  const shaped = toClaudeMessages(messages, !!opts.json);
  // Thinking is always on for this model family and shares max_tokens with the answer, so the cap is far above the answer size.
  const stream = client.beta.messages.stream({
    model: ep.model, max_tokens: Math.max(8000, (opts.maxTokens ?? 400) * 8),
    ...(claudeHasFallback(ep.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    output_config: { effort: config.claudeEffort },
    ...(shaped.system ? { system: shaped.system } : {}),
    messages: shaped.messages,
  }, { signal });
  for await (const event of stream) {
    alive(); // thinking counts as progress: the first text token can come late
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield event.delta.text;
  }
  const final = await stream.finalMessage();
  if (final.stop_reason === 'refusal') throw new Error('claude declined this request');
}

async function* readNdjson(body: ReadableStream<Uint8Array>, pick: (o: unknown) => string): AsyncGenerator<string> {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const t = pick(JSON.parse(line));
      if (t) yield t;
    }
  }
}

async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      const o = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> };
      const t = o.choices?.[0]?.delta?.content;
      if (t) yield t;
    }
  }
}
