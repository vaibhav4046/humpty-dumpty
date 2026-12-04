import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');

function env(name: string, fallback: string): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

export const config = {
  port: Number(env('PORT', '8787')),
  root,
  host: env('HD_HOST', '127.0.0.1'),
  dataDir: env('HD_DATA_DIR', resolve(root, 'data')),
  webDist: resolve(root, 'web', 'dist'),
  /** 'ollama' (native /api/chat, think:false) | 'openai' (any OpenAI-compatible server) | 'off' (offline brain only) */
  llmProvider: env('HD_LLM', 'ollama') as 'ollama' | 'openai' | 'off',
  llmBaseUrl: env('HD_LLM_URL', 'http://localhost:11434'),
  llmModel: env('HD_LLM_MODEL', 'qwen3.5:4b'),
  llmApiKey: env('HD_LLM_KEY', ''),
  llmTimeoutMs: Number(env('HD_LLM_TIMEOUT_MS', '45000')),
  embedModel: env('HD_EMBED_MODEL', 'all-minilm'),
  embedProvider: env('HD_EMBED', 'ollama') as 'ollama' | 'off',
  /** hours between digests; 0 disables */
  digestEveryHours: Number(env('HD_DIGEST_HOURS', '24')),
  jobScanEveryHours: Number(env('HD_JOBSCAN_HOURS', '24')),
  liveJobSources: env('HD_LIVE_JOBS', 'on') === 'on',
  slackWebhook: env('HD_SLACK_WEBHOOK', ''),
  cookieName: 'hd_session',
  sessionDays: 14,
};

export function ensureDataDir(): string {
  mkdirSync(config.dataDir, { recursive: true });
  return config.dataDir;
}
