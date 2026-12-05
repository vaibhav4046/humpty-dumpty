// Pure helpers for the "Your AI model" card (ModelConnect.tsx). Mirrors server/src/routes/model.ts.

export type Provider = 'claude' | 'openai';

export interface ModelView {
  provider: Provider | null; model: string | null; baseUrl: string | null; keyHint: string | null;
  lastOkAt: string | null; lastError: string | null; active: 'user' | 'operator' | 'offline';
  operator: { provider: string; model: string };
}

export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (balanced)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, cheapest)' },
] as const;

/** OpenAI-compatible base URLs (the part before /chat/completions). Vendor addresses change: check the provider's docs if one fails. */
export const PRESETS = [
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', hint: 'e.g. meta-llama/llama-3.3-70b-instruct' },
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', hint: 'e.g. llama-3.3-70b-versatile' },
  { id: 'gemini', label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', hint: 'e.g. gemini-2.5-flash' },
  { id: 'together', label: 'Together', baseUrl: 'https://api.together.xyz/v1', hint: 'e.g. meta-llama/Llama-3.3-70B-Instruct-Turbo' },
  { id: 'custom', label: 'Other (paste a base URL)', baseUrl: '', hint: 'the model name your server uses' },
] as const;

export type PresetId = (typeof PRESETS)[number]['id'];

export const presetFor = (baseUrl: string | null): PresetId => PRESETS.find((p) => p.baseUrl && p.baseUrl === baseUrl)?.id ?? 'custom';

export interface Draft { provider: Provider; model: string; baseUrl: string; apiKey: string }

/** The PUT body, or an error to show. The key may be left empty only to keep a saved one (`hasKey`). */
export function buildPayload(d: Draft, hasKey: boolean): { body: Record<string, string> } | { error: string } {
  const key = d.apiKey.trim();
  if (!key && !hasKey) return { error: 'Paste your API key.' };
  const model = d.model.trim();
  if (!model) return { error: 'Choose a model.' };
  if (d.provider === 'claude') return { body: { provider: 'claude', model, ...(key ? { apiKey: key } : {}) } };
  const baseUrl = d.baseUrl.trim();
  if (!/^https?:\/\/\S+$/i.test(baseUrl)) return { error: 'The base URL must start with https:// (or http://).' };
  return { body: { provider: 'openai', baseUrl, model, ...(key ? { apiKey: key } : {}) } };
}

/** One line saying which brain answers right now. */
export function activeLabel(v: ModelView): string {
  if (v.active === 'user') return `Your agent uses your own model: ${v.model}.`;
  if (v.active === 'operator') return `Your agent uses this server's model (${v.operator.provider}${v.operator.model ? `, ${v.operator.model}` : ''}).`;
  return 'Your agent uses the offline rules brain: no AI model is connected.';
}
