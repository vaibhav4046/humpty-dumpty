import { config } from './config.ts';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmStatus {
  provider: string;
  model: string;
  available: boolean;
  checkedAt: number;
  note: string;
}

let status: LlmStatus = { provider: config.llmProvider, model: config.llmModel, available: false, checkedAt: 0, note: 'unchecked' };

export function getLlmStatus(): LlmStatus {
  return status;
}

async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

function headers(): Record<string, string> {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (config.llmApiKey) h.authorization = `Bearer ${config.llmApiKey}`;
  return h;
}

/** Probe the configured model server. Safe to call repeatedly. */
export async function probeLlm(): Promise<LlmStatus> {
  if (config.llmProvider === 'off') {
    status = { ...status, available: false, checkedAt: Date.now(), note: 'LLM disabled (HD_LLM=off): offline brain in use' };
    return status;
  }
  try {
    const url = config.llmProvider === 'ollama' ? `${config.llmBaseUrl}/api/tags` : `${config.llmBaseUrl}/v1/models`;
    const res = await fetchWithTimeout(url, { headers: headers() }, 2500);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { models?: Array<{ name: string }>; data?: Array<{ id: string }> };
    const names = (body.models?.map((m) => m.name) ?? body.data?.map((m) => m.id) ?? []) as string[];
    const has = names.some((n) => n === config.llmModel || n.startsWith(config.llmModel.split(':')[0]));
    status = {
      provider: config.llmProvider,
      model: config.llmModel,
      available: has || config.llmProvider === 'openai',
      checkedAt: Date.now(),
      note: has || config.llmProvider === 'openai' ? 'ok' : `model ${config.llmModel} not found on server (have: ${names.slice(0, 5).join(', ')})`,
    };
  } catch (e) {
    status = { ...status, available: false, checkedAt: Date.now(), note: `unreachable: ${e instanceof Error ? e.message : String(e)}` };
  }
  return status;
}

let warm = config.llmProvider === 'openai';

/** True only when the model server answers AND the model is loaded (cold loads can take minutes on small GPUs). */
export function llmReady(): boolean {
  return status.available && warm;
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
}

/** Stream tokens from the model. Throws on transport error/timeouts (caller falls back to the offline brain). */
export async function* streamChat(messages: LlmMessage[], opts: ChatOpts = {}): AsyncGenerator<string> {
  const ctl = new AbortController();
  const overall = setTimeout(() => ctl.abort(new Error('llm timeout')), opts.timeoutMs ?? config.llmTimeoutMs);
  let firstTimer: NodeJS.Timeout | undefined = setTimeout(() => ctl.abort(new Error('first token timeout')), opts.firstTokenMs ?? 12_000);
  const gotToken = (): void => {
    if (firstTimer) { clearTimeout(firstTimer); firstTimer = undefined; }
  };
  try {
    const ollama = config.llmProvider === 'ollama';
    const res = await fetch(ollama ? `${config.llmBaseUrl}/api/chat` : `${config.llmBaseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: headers(),
      signal: ctl.signal,
      body: JSON.stringify(
        ollama
          ? {
              model: config.llmModel, messages, stream: true, think: false, keep_alive: '60m',
              ...(opts.json ? { format: 'json' } : {}),
              options: { temperature: opts.temperature ?? 0.6, num_predict: opts.maxTokens ?? 400 },
            }
          : {
              model: config.llmModel, messages, stream: true, temperature: opts.temperature ?? 0.6, max_tokens: opts.maxTokens ?? 400,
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
