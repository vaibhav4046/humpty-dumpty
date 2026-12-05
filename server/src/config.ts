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
  /** 'auto' (probe local Ollama, then an OpenAI-compatible endpoint if configured, else the rules brain) | 'ollama' (native /api/chat) | 'openai' (any OpenAI-compatible server) | 'off' (offline brain only) */
  llmProvider: env('HD_LLM', 'auto') as 'auto' | 'ollama' | 'openai' | 'claude' | 'off',
  /** Claude through the official SDK. The SDK reads ANTHROPIC_API_KEY (or ANTHROPIC_AUTH_TOKEN) itself; the key is never stored here. */
  claudeModel: env('HD_CLAUDE_MODEL', 'claude-opus-5-5'),
  claudeEffort: env('HD_CLAUDE_EFFORT', 'low') as 'low' | 'medium' | 'high' | 'xhigh' | 'max',
  llmBaseUrl: env('HD_LLM_URL', 'http://localhost:11434'),
  llmModel: env('HD_LLM_MODEL', 'qwen3.5:4b'),
  llmApiKey: env('HD_LLM_KEY', ''),
  llmTimeoutMs: Number(env('HD_LLM_TIMEOUT_MS', '45000')),
  /** Raw knobs for llm.ts (it resolves presets and defaults). `undefined` = not set; an empty models path means "skip the probe". */
  llmUrlSet: !!process.env.HD_LLM_URL,
  llmModelSet: !!process.env.HD_LLM_MODEL,
  llmPreset: env('HD_LLM_PRESET', '').toLowerCase(),
  llmChatPath: process.env.HD_LLM_CHAT_PATH as string | undefined,
  llmModelsPath: process.env.HD_LLM_MODELS_PATH as string | undefined,
  /** HD_LLM_ACK_PRIVACY=1: the operator has read the hosted provider's data terms (required for the gemini preset). */
  llmAckPrivacy: env('HD_LLM_ACK_PRIVACY', '') === '1',
  /** HD_ALLOW_PRIVATE_LLM=on lets a user's own model base URL point at a private or loopback address (a LAN Ollama). Off by default: SSRF. */
  allowPrivateLlm: env('HD_ALLOW_PRIVATE_LLM', 'off') === 'on',
  /** Where `auto` mode looks for a local Ollama. */
  ollamaUrl: env('HD_OLLAMA_URL', 'http://localhost:11434'),
  embedModel: env('HD_EMBED_MODEL', 'all-minilm'),
  /** 'auto' = Ollama if it answers, else the in-process ONNX model if @huggingface/transformers resolves, else TF-IDF. */
  embedProvider: env('HD_EMBED', 'auto') as 'auto' | 'ollama' | 'local' | 'off',
  embedLocalModel: env('HD_EMBED_LOCAL_MODEL', 'Xenova/all-MiniLM-L6-v2'),
  /** Optional off-host backup: any HTTPS endpoint that accepts PUT (upload) and GET (download), e.g. an S3 presigned URL. */
  backupUrl: env('HD_BACKUP_URL', ''),
  backupToken: env('HD_BACKUP_TOKEN', ''),
  /** HTTP mail (for hosts that block SMTP ports). 'generic' JSON POST or 'resend'. */
  mailHttpUrl: env('HD_MAIL_HTTP_URL', ''),
  mailHttpToken: env('HD_MAIL_HTTP_TOKEN', ''),
  mailProvider: env('HD_MAIL_PROVIDER', 'generic') as 'generic' | 'resend',
  /** hours between digests; 0 disables */
  digestEveryHours: Number(env('HD_DIGEST_HOURS', '24')),
  jobScanEveryHours: Number(env('HD_JOBSCAN_HOURS', '24')),
  liveJobSources: env('HD_LIVE_JOBS', 'on') === 'on',
  slackWebhook: env('HD_SLACK_WEBHOOK', ''),
  /** smtp://user:pass@host:587 (STARTTLS) or smtps://user:pass@host:465. Empty = emails stay in the local outbox. */
  smtpUrl: env('HD_SMTP_URL', ''),
  mailFrom: env('HD_MAIL_FROM', 'Humpty & Dumpty <no-reply@localhost>'),
  /** Used for links in emails (password reset, verification). */
  // Render sets RENDER_EXTERNAL_URL itself, so links in emails are right there without any setup
  publicUrl: env('HD_PUBLIC_URL', env('RENDER_EXTERNAL_URL', `http://localhost:${env('PORT', '8787')}`)).replace(/\/+$/, ''),
  /** 'on' = believe X-Forwarded-For / -Proto (only behind your own reverse proxy). */
  trustProxy: env('HD_TRUST_PROXY', 'off') === 'on',
  /** Public ATS boards to ingest, e.g. "greenhouse:gitlab,lever:spotify,ashby:ramp". */
  boards: env('HD_BOARDS', '').split(',').map((s) => s.trim()).filter(Boolean),
  /** Contact URL sent in the User-Agent of every outbound job-feed request, so providers can reach the operator. */
  contactUrl: env('HD_CONTACT_URL', 'https://github.com/vaibhav4046/humpty-dumpty'),
  /** Board registry seed (JSON array of {provider, token, company, domain}) and an optional URL for a community-maintained copy. */
  boardsFile: env('HD_BOARDS_FILE', resolve(root, 'server', 'seed', 'boards.seed.json')),
  boardsUrl: env('HD_BOARDS_URL', ''),
  /** Boards scanned in the background right after first boot, and per scan cycle after that. */
  scanFirstBatch: Number(env('HD_SCAN_FIRST_BATCH', '40')),
  scanBatch: Number(env('HD_SCAN_BATCH', '60')),
  /** Hard cap on jobs read from one board (reported as truncated, never silent). */
  boardMaxJobs: Number(env('HD_BOARD_MAX_JOBS', '1000')),
  /**
   * Search, feeds and benchmarks use only the newest N open roles (and N closed ones for the "why not" count); 0 = no cap.
   * The importer has no total limit, and ranking ~17k roles ran a 512 MB host out of memory. Raise it on bigger hosts.
   */
  searchMaxJobs: Math.max(0, Math.floor(Number(env('HD_SEARCH_MAX_JOBS', '8000')) || 0)),
  /** 'auto' = demo data only on localhost or outside production. */
  demoData: env('HD_DEMO_DATA', 'auto') as 'auto' | 'on' | 'off',
  /** hours between automatic database backups; 0 disables */
  backupEveryHours: Number(env('HD_BACKUP_HOURS', '0')),
  /** Email of the operator who may change instance settings. Empty = the first registered account is the admin. */
  adminEmail: env('HD_ADMIN_EMAIL', '').trim().toLowerCase(),
  /** hours between autopilot runs (re-match and notify); 0 disables. Fractions allowed (0.5 = every 30 minutes). */
  autopilotEveryHours: Number(env('HD_AUTOPILOT_HOURS', '1')),
  /**
   * log2 of the scrypt cost N for new password hashes (r=8, p=1). 17 is the OWASP figure and takes about 225 ms here. Old hashes keep
   * working and are upgraded at the next login. `node --test` children get 14, otherwise every sign-up in the suite costs a quarter second.
   */
  scryptLog2N: Number(env('HD_SCRYPT_LOG2N', process.env.NODE_TEST_CONTEXT ? '14' : '17')),
  /** Distinct candidate cards one company account may read per 24 hours (demo candidates do not count). */
  cardReadsPerDay: Number(env('HD_CARD_READS_PER_DAY', '200')),
  /** Content-Security-Policy: 'on' enforces, 'report-only' only reports in the browser console, 'off' sends none. */
  csp: env('HD_CSP', 'on') as 'on' | 'report-only' | 'off',
  cookieName: 'hd_session',
  sessionDays: 14,
};

/** Fictional demo candidates and jobs are shown only when this is true. */
export function demoMode(): boolean {
  if (config.demoData === 'on') return true;
  if (config.demoData === 'off') return false;
  return ['localhost', '127.0.0.1', '::1'].includes(config.host) || process.env.NODE_ENV !== 'production';
}

export function ensureDataDir(): string {
  mkdirSync(config.dataDir, { recursive: true });
  return config.dataDir;
}
