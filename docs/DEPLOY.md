# Hosting Humpty & Dumpty for real people

This is the checklist for running a public instance. What is **verified** and what is **not** is marked at the end (section 11). Short version: the Node code paths were tested on the author's machine against local fake servers; **Docker, every cloud template, every hosted LLM and every real email provider were never run.**

## 1. Run it

**Docker** (never built by the author: build once and check `/api/health`):

```powershell
docker compose up -d --build
```

**Plain Node 24** (run on the author's machine):

```powershell
npm ci
npm run build
$env:NODE_ENV = "production"; $env:HD_DEMO_DATA = "off"; $env:HD_ADMIN_EMAIL = "you@example.com"
$env:HD_HOST = "0.0.0.0"; $env:HD_DATA_DIR = "D:\hd-data"; npm start
```

State is one SQLite file (`humpty.db`) in `HD_DATA_DIR`. Back it up (section 7). To pick a host, see the comparison table in section 2.

**Three settings to make before real people sign up**

- `HD_DEMO_DATA=off`. In `auto` mode the 48 fictional demo jobs and 96 fictional demo candidates are shown when the server binds to localhost **or** `NODE_ENV` is not `production` (`server/src/config.ts`). The Docker image sets `NODE_ENV=production` and a non-local `HD_HOST`, so demo data is off there. A plain `npm start` with `HD_HOST=0.0.0.0` and no `NODE_ENV` still shows demo data. Setting `off` explicitly removes the doubt.
- `HD_ADMIN_EMAIL`. If it is empty, the **first account ever registered** is the admin (it can close sign-ups and change instance settings). On a public server, register your own account first, or set this variable.
- Mail (section 4). Without it, password-reset and confirmation links appear only in the server log.

## 2. Where to host it (honest comparison)

Figures come from the vendors' own pages as read on 2026-12-04 (see `docs/research/supply-and-autonomy.md`, section D.2). Prices and limits change: re-read before you commit.

| Host | Persistent disk for SQLite | Free? | Limits and catches | Template in this repo |
|---|---|---|---|---|
| **Your own machine / Raspberry Pi / home server** | Yes | Hardware only | Needs a tunnel or port forwarding; residential IP | `docker-compose.yml` (unrun) |
| **Oracle Cloud Always Free** | Yes (up to 200 GB block) | Yes | Idle instances may be reclaimed; needs an account with a card; manual VM setup | `deploy/oracle/cloud-init.yaml` (unrun) |
| **Fly.io** | Yes (a volume: one machine, one region, no replication, daily snapshots) | No: new accounts get a small credit, then roughly $2 to $7 a month | Run exactly one machine (single-writer SQLite) | `fly.toml` (unrun) |
| **Render** | Only on a **paid** instance with a disk | No (free web service has no disk: the database is wiped on every redeploy, restart and spin-down) | Free sleeps after ~15 min idle; **free blocks outbound SMTP ports 25/465/587** (use HTTP mail, section 4); one instance only | `render.yaml` (unrun) |
| **Railway** | Volume (0.5 GB on the free plan) | A small monthly allowance | Plan semantics vary; no template here | none |
| **Koyeb** | Not on the free instance (third-party source only) | One free instance | Scale-to-zero | none |
| **Hugging Face Docker Space** | No: disk is lost on every restart | Free tier | Persist only via `HD_BACKUP_URL` or an external store; port 7860 (set `PORT=7860`) | none |
| **GitHub Codespaces** | Yes, with the codespace | 120 compute hours a month on GitHub Free | For development and demos, not always-on | `.devcontainer/devcontainer.json` (unrun) |
| **Cloudflare Workers** | n/a | n/a | Cannot run it: no `node:sqlite`, no raw SMTP sockets (untested) | none |

**Persistent, always-on and free** is only Oracle (with the reclamation risk) or hardware you own. Everything else costs a few dollars a month or loses data unless you set `HD_BACKUP_URL` (section 7), and even then you lose whatever changed since the last backup.

## 3. TLS and the reverse proxy

Terminate TLS in front of the app. Caddy does it with two lines:

```
jobs.example.com {
    reverse_proxy localhost:8787
}
```

Then set:

| Variable | Value | Why |
|---|---|---|
| `HD_PUBLIC_URL` | `https://jobs.example.com` | links in reset and verification emails |
| `HD_TRUST_PROXY` | `on` | rate limits use the real client address from `X-Forwarded-For`. **Only** turn on behind your own proxy: otherwise anyone can fake the header |

With `on`, session cookies get `Secure` and the server sends HSTS when the proxy reports HTTPS. (Render and Fly terminate TLS for you: set `HD_TRUST_PROXY=on` there; the templates do.)

## 4. Real email

Without any mail setting every email stays in the in-app outbox (fine for trying it out, useless for real users). Password-reset and confirmation links are also printed to the server log, so the operator can read them (`[hd] reset link for ... (no SMTP configured)`). `GET /api/health` reports `emailConfigured: false` and `mail.notice: "email is not configured on this server"` so the web app can warn people that a reset link will not arrive.

**SMTP**

```
HD_SMTP_URL=smtps://user:password@smtp.yourprovider.com:465     # implicit TLS
HD_SMTP_URL=smtp://user:password@smtp.yourprovider.com:587      # STARTTLS
HD_MAIL_FROM="Humpty & Dumpty <hello@jobs.example.com>"
```

**HTTP (when the host blocks SMTP ports, e.g. Render free)**: set `HD_MAIL_HTTP_URL` (https only; plain http is accepted for localhost only) and optionally `HD_MAIL_HTTP_TOKEN` (sent as `Authorization: Bearer ...`). If both HTTP and SMTP are set, HTTP wins. Two payload shapes:

- `HD_MAIL_PROVIDER=generic` (default): `POST` with `Content-Type: application/json` and body `{"to":"a@b.c","subject":"...","text":"...","from":"Name <addr>"}`. Any 2xx is success; anything else is retried. Point it at your own relay or a small serverless function that forwards to your mail service.
- `HD_MAIL_PROVIDER=resend`: follows Resend's public "send email" shape: `POST https://api.resend.com/emails` (the default URL for this provider) with `{"from","to":["..."],"subject","text"}` and `HD_MAIL_HTTP_TOKEN` set to the API key. **This adapter was only run against a local fake endpoint, never against Resend.** Sending from your own domain needs the provider's domain verification.

Notes that apply to both:

- Percent-encode special characters in the SMTP user and password (`@` becomes `%40`).
- The SMTP client refuses to send credentials over a non-TLS connection to anything except localhost; the HTTP client refuses a non-https URL (except localhost). Errors stored in the outbox never contain the URL or token.
- Outbox status shows `sent`, `pending` (retrying every 15 s, five tries) or `failed` with the error in the database (`outbox.last_error`).
- Once any real mail path is on, new accounts must confirm their email before they can list a role or be introduced to people. Password reset works through the same mail.
- Configure SPF, DKIM and DMARC for the sending domain at your mail provider, or messages land in spam.

## 5. A brain (zero configuration first)

`HD_LLM` now defaults to `auto`, which needs no setup:

1. Probe a local Ollama (`HD_OLLAMA_URL`, default `http://localhost:11434`, short timeout). If it answers and has `HD_LLM_MODEL` (default `qwen3.5:4b`), use it.
2. Otherwise, if `HD_LLM_URL` or `HD_LLM_PRESET` is set, use that OpenAI-compatible endpoint.
3. Otherwise the built-in rules-based interviewer runs and the app says so.

It re-probes every few minutes in the background, so starting Ollama later works without a restart. The live state (mode, provider, model, `available`, `reachable`, `hosted`, `warning`) is in the `llm` object of `GET /api/health`.

The 12 second first-token timeout still falls back to the rules brain on every turn.

### Pointing at an OpenAI-compatible server (fixed URL guidance)

Set `HD_LLM_URL` to the server's **base URL**. The code appends `HD_LLM_CHAT_PATH` (default `/v1/chat/completions`) and probes `HD_LLM_MODELS_PATH` (default `/v1/models`; set it to an empty string to skip the probe). A trailing `/v1`, a trailing slash, an `/openai` segment, or even the full pasted endpoint no longer produce `/v1/v1/...`: all of these resolve to the same chat URL:

```
HD_LLM_URL=https://api.example.com
HD_LLM_URL=https://api.example.com/
HD_LLM_URL=https://api.example.com/v1
HD_LLM_URL=https://api.example.com/v1/chat/completions
```

Servers whose paths have no `/v1` (Gemini's OpenAI-compatible endpoint) set `HD_LLM_CHAT_PATH=/chat/completions` and `HD_LLM_MODELS_PATH=/models`, or just use the preset.

```
HD_LLM=auto                       # or openai to refuse local Ollama and use only the endpoint
HD_LLM_URL=https://your-provider.example/v1
HD_LLM_MODEL=the-model-name
HD_LLM_KEY=...
```

### Presets

`HD_LLM_PRESET=groq|openrouter|gemini|cerebras` fills the base URL, paths and a one-line privacy warning that is logged at startup and shown in `/api/health`. You still supply `HD_LLM_KEY`, and for openrouter, gemini and cerebras also `HD_LLM_MODEL` (no model id is guessed; the groq preset defaults to `llama-3.1-8b-instant`, from a third-party source). **Vendor URLs, model ids, free-tier limits and terms change: the presets come from the research notes (2026-12-04), two base URLs (OpenRouter, Cerebras) were not confirmed on the vendors' pages, and none was ever tried with a real key.** Re-check each vendor's page first. An explicit `HD_LLM_URL` overrides the preset URL.

| Preset | Base URL used | Privacy note |
|---|---|---|
| `groq` | `https://api.groq.com/openai` | chat text goes to Groq |
| `openrouter` | `https://openrouter.ai/api` | goes to OpenRouter and the model host; free models are rate limited (20 requests/min, 50/day under 10 credits, per the research) |
| `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai` | **free tier forbids personal data and EEA/UK/CH users and may be used to improve Google products**: refused unless `HD_LLM_ACK_PRIVACY=1` |
| `cerebras` | `https://api.cerebras.ai` | trial credits, not a standing free tier |

### Privacy guard

When the endpoint is hosted (a preset, or any non-private host), every message is passed through a redaction step before it leaves the machine: email addresses, links, phone numbers and "my name is ..." become `[email]`, `[link]`, `[phone]`, `my name is [name]`. Pay ranges and year ranges are kept. This is regex-based and best effort: it will miss a name written any other way, and free text can still identify someone. A local Ollama gets the text unchanged. **Chat text is sent to that server; say so in your privacy policy if it is not your own machine.** For a public candidate-facing instance prefer local Ollama or the rules brain.

### Embeddings

`HD_EMBED=auto` (default) tries Ollama (`HD_OLLAMA_URL`, or `HD_LLM_URL` only when `HD_LLM=ollama`; embedding text is never sent to a hosted LLM URL), then an in-process ONNX MiniLM model (`HD_EMBED_LOCAL_MODEL`, default `Xenova/all-MiniLM-L6-v2`) **only if `@huggingface/transformers` is installed** (it is in this monorepo through `web`; the Docker image does not include it), then plain TF-IDF. The local model loads lazily on first use in the background and never blocks startup or a request for more than ~1.5 s; if it cannot load, matching quietly uses TF-IDF and the reason is in `GET /api/health` under `embeddings.reason`. Modes: `auto`, `ollama`, `local`, `off`. The first local load downloads model weights from the Hugging Face hub (about tens of MB) into `HD_DATA_DIR/models`: that download was never exercised by the author.

## 6. Real jobs

The background scanner and manual scans (`POST /api/jobs/scan`) run only when `HD_LIVE_JOBS` is `on`. Board detection and adoption by employers still make requests either way.

**What runs.** At start, the server scans the first `HD_SCAN_FIRST_BATCH` (40) boards plus the aggregator feeds, in the background (startup is not blocked). Boards never checked before keep being drained every 10 minutes. Then a normal cycle runs every `HD_JOBSCAN_HOURS` (24) and takes the next `HD_SCAN_BATCH` (60) due boards. With the 173 seed boards, a fresh install therefore fills over several cycles, not instantly.

**Employer boards (ATS).** The registry starts from `server/seed/boards.seed.json` (173 boards: 105 Greenhouse, 38 Ashby, 15 Lever, 12 SmartRecruiters, 3 Recruitee). Readers exist for Greenhouse, Lever (and Lever EU), Ashby, SmartRecruiters, Recruitee, Teamtailor and Personio. Workable links are recognised but not readable. Add boards with:

```
HD_BOARDS=greenhouse:gitlab,lever:spotify,ashby:ramp
```

(the part after the colon is the company's board name in its careers URL), or `HD_BOARDS_FILE` (your own JSON list), or `HD_BOARDS_URL` (a JSON list fetched at most every 6 hours). A board that answers 404 three times is marked dead and rechecked after 30 days. A truncated read (`HD_BOARD_MAX_JOBS`, 1000) never closes postings it did not reach.

**Aggregators.** Remotive (at most every 6 hours), Arbeitnow and Jobicy (hourly). Each keeps its provider and links back to the provider's posting. They are never shown on the guest-visible `GET /api/public/jobs`, which lists employer-sourced roles only.

**Politeness.** One request at a time per host, a gap of about a second between requests, back-off on 429 and 5xx, and the `User-Agent` carries `HD_CONTACT_URL`. Set it to a page where providers can reach you.

**Clean-up.** Postings that leave a feed or board are closed on the next scan. The same role from two sources is merged and the employer's own ATS wins. Opening a role in Explore does a quick live check against the provider (cached for hours; an unclear answer means "unknown", never "closed").

**Operator switches.** The admin account can change demo mode, open sign-ups, scan cadence and enabled sources in Settings (`/api/admin/settings`). Demo mode applies at once. A switched-off source is skipped from the next scan, and a new scan cadence applies within a minute; no restart is needed. Jobs already stored from a switched-off source stay until they close.

**Employers on your instance** can bring their own jobs: Dumpty, "Bring your roles" (`/dumpty/bring`), paste a careers URL or domain. The server detects the board (20 detections an hour per user), previews it, and on adopt (10 an hour) registers and scans it at once. To mark the company as claimed, the employer publishes the line `humpty-verify=<secret>` either as a DNS TXT record on the domain or as a plain-text file at `https://<domain>/.well-known/humpty-verify.txt`. Verification checks DNS first, then the file, and is limited to 30 tries an hour. Detection and file checks refuse private and loopback addresses.

Employers can also list a role they wrote themselves: open the role in Dumpty, go to the "Fairness & hooks" tab and switch on "Visible to candidates". It needs a brief with at least one skill and 50% completeness, and a confirmed email when mail is on. Candidates see the summary and pitch only. Criteria, signals and anti-signals stay private. Applying is the candidate's consent: the employer then receives the profile summary and contact details.

**Finding more boards.** `node scripts/discover-boards.mjs [--hn] [--verify]` looks for supported board links in the jobs already stored (and, with `--hn`, in the latest "Ask HN: Who is hiring?" thread) and writes `data/boards.candidates.json` for you to review. It never edits the seed file.

## 7. Backups, and restore on ephemeral hosts

```powershell
npm run backup -w server          # writes data/backups/humpty-<time>.db, keeps the newest 7
```

or set `HD_BACKUP_HOURS=24` to do it automatically. Copy the folder off the machine. Restore by stopping the server and replacing `humpty.db` with a backup.

**Off-host copy for hosts that lose their disk.** Set `HD_BACKUP_URL` to one HTTPS URL that accepts `PUT` (upload) and `GET` (download): an S3, R2 or B2 presigned URL, or any endpoint you control, with an optional `HD_BACKUP_TOKEN` sent as `Authorization: Bearer ...`. Presigned URLs expire, so for S3-style storage prefer a long expiry or your own small proxy. Then:

- every backup (`HD_BACKUP_HOURS`, `npm run backup -w server`, and one final copy on SIGTERM) is uploaded after the local snapshot;
- at boot, **only if `humpty.db` is missing or empty**, the server downloads the object, checks it is a healthy SQLite file, and restores it before opening the database. An existing database is never overwritten;
- the URL and token are never logged; errors say only "HTTP 401" or a network code.

A step-by-step setup with a free Cloudflare Worker + KV as that URL, and a Render free blueprint around it, is in [FREE-HOSTING.md](FREE-HOSTING.md) (the Worker is in `deploy/cloudflare-backup/`).

**This is not a replacement for real backups.** It is one object overwritten each time (no history unless your bucket is versioned), changes since the last upload are lost, the whole file is held in memory, and the file is protected only by transport encryption and your bucket's access control. Restore on boot was run against a local fake storage server, never against S3 or a real host.

## 8. People's rights

Every account has **Account, Download my data** (JSON) and **Delete my account** (hard delete of profile, tracker, intros, messages, emails, and for employers their roles and listings). If you host this for the public you are the data controller: publish a privacy policy and a contact address.

## 9. All settings in one table

Read from `server/src/config.ts` on 2026-12-04. Everything is read once at start, so a restart applies a change. The admin screen can override demo mode, sign-ups, scan cadence and sources (see `docs/API-SETTINGS.md`).

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | server port |
| `HD_HOST` | `127.0.0.1` | bind address (`0.0.0.0` in containers) |
| `HD_DATA_DIR` | `./data` | SQLite location |
| `HD_PUBLIC_URL` | `http://localhost:<PORT>` | base URL in emailed links |
| `HD_TRUST_PROXY` | `off` | `on` only behind your own proxy |
| `HD_ADMIN_EMAIL` | empty | operator account. Empty = the first registered account is admin |
| `HD_DEMO_DATA` | `auto` | `auto`, `on`, `off`: fictional demo jobs and candidates (`auto` = on when bound to localhost or `NODE_ENV` is not `production`) |
| `HD_LLM` | `auto` | `auto` (Ollama, then configured endpoint, then rules brain), `ollama`, `openai`, `off` |
| `HD_OLLAMA_URL` | `http://localhost:11434` | where `auto` looks for Ollama |
| `HD_LLM_URL` | `http://localhost:11434` | model server base URL (`ollama` mode, or the OpenAI-compatible endpoint); trailing `/v1` is fine |
| `HD_LLM_MODEL` | `qwen3.5:4b` (groq preset: `llama-3.1-8b-instant`) | model id |
| `HD_LLM_KEY` | empty | bearer key for the endpoint |
| `HD_LLM_PRESET` | empty | `groq`, `openrouter`, `gemini`, `cerebras` |
| `HD_LLM_CHAT_PATH` | `/v1/chat/completions` (preset may differ) | path appended to the base URL |
| `HD_LLM_MODELS_PATH` | `/v1/models` (preset may differ) | availability probe path; set empty to skip the probe |
| `HD_LLM_ACK_PRIVACY` | empty | `1` = you have read the hosted provider's data terms; required for the Gemini preset |
| `HD_LLM_TIMEOUT_MS` | `45000` | overall model call timeout (first token must arrive within 12 s) |
| `HD_EMBED` | `auto` | `auto`, `ollama`, `local`, `off` |
| `HD_EMBED_MODEL` | `all-minilm` | Ollama embedding model |
| `HD_EMBED_LOCAL_MODEL` | `Xenova/all-MiniLM-L6-v2` | in-process ONNX model for `local` |
| `HD_SMTP_URL` | empty | `smtp(s)://user:pass@host:port` |
| `HD_MAIL_HTTP_URL` | empty (resend provider: `https://api.resend.com/emails`) | HTTPS mail endpoint |
| `HD_MAIL_HTTP_TOKEN` | empty | bearer token / API key for the mail endpoint |
| `HD_MAIL_PROVIDER` | `generic` | `generic` JSON shape or `resend` |
| `HD_MAIL_FROM` | `Humpty & Dumpty <no-reply@localhost>` | From header |
| `HD_LIVE_JOBS` | `on` | pull public job sources; anything other than `on` stays offline |
| `HD_JOBSCAN_HOURS` | `24` | hours between scan cycles (0 = no recurring cycle) |
| `HD_BOARDS` | empty | extra ATS boards, `provider:token,...` |
| `HD_BOARDS_FILE` | `server/seed/boards.seed.json` | board registry seed (JSON array of `{provider, token, company, domain}`) |
| `HD_BOARDS_URL` | empty | optional URL of a shared board list, fetched at most every 6 hours |
| `HD_SCAN_FIRST_BATCH` | `40` | boards scanned right after boot |
| `HD_SCAN_BATCH` | `60` | boards scanned per cycle |
| `HD_BOARD_MAX_JOBS` | `1000` | cap per board (reported as truncated) |
| `HD_SEARCH_MAX_JOBS` | `8000` | search, feeds and pay benchmarks use only the newest N open roles; keeps a 512 MB host from running out of memory. 0 = no cap |
| `HD_CONTACT_URL` | the project's repository URL | sent in the `User-Agent` of outbound job requests; set your own |
| `HD_DIGEST_HOURS` | `24` | hours between digests; 0 disables |
| `HD_AUTOPILOT_HOURS` | `1` | hours between autopilot runs (opt-in users only); 0 disables; fractions allowed |
| `HD_SLACK_WEBHOOK` | empty | Slack incoming webhook that gets one line per pipeline event |
| `HD_BACKUP_HOURS` | `0` | automatic backups every N hours; 0 = off |
| `HD_BACKUP_URL` | empty | off-host backup object (HTTPS PUT/GET); restore-on-boot when the database is missing |
| `HD_BACKUP_TOKEN` | empty | bearer token for `HD_BACKUP_URL` |

Also read, but not part of `config.ts`: `NODE_ENV` (only for `HD_DEMO_DATA=auto`) and `HD_SEED_INTRO_MS` (default `4000`: how long a demo candidate takes to "answer" an intro; mainly for tests). The dev server (`npm run dev`) also reads `HD_WEB_PORT` (default `5173`) and `HD_API` (default `http://localhost:8787`).

## 10. The deploy templates

All four are **unrun**: the author had no Docker and no cloud account.

- `render.yaml`: Render Blueprint, paid instance plus a 1 GB disk (the free tier cannot keep SQLite). Notes in the file for the free-with-backup variant.
- `fly.toml`: one machine, `/data` volume, health check on `/api/health`. Follow the commands in its header; Fly is not free.
- `deploy/oracle/cloud-init.yaml`: installs Docker from Ubuntu packages, clones this repo, starts compose with `HD_BACKUP_HOURS=24`. No secrets inline: you edit `/opt/humpty-dumpty/.env` afterwards. Open the ports in Oracle's security list and the VM's iptables yourself.
- `.devcontainer/devcontainer.json`: Node 24 and forwarded ports 5173 and 8787, for "Open in Codespaces". Codespaces port visibility defaults to private; this was not tested.

The `Dockerfile` is a two-stage build. It starts as root only to `chown` the data directory (platform volumes mount root-owned) and then drops to the `node` user with `setpriv`. It sets `NODE_ENV=production`, `HD_HOST=0.0.0.0` and `HD_DATA_DIR=/data`, so demo data is off by default in the image. That entrypoint was syntax-checked and its non-root branch run on the author's machine; the root branch was not. The compose file defaults `HD_BACKUP_HOURS` to 24.

## 11. What is verified and what is not

The "verified" items come from the author's own runs and from the test files in `server/src/*.test.ts` and `web/src`. This documentation pass read the code to check every claim in the docs, but it did not re-run the test suite. Test files also exist for matching, settings, learning and autopilot (`matching*.test.ts`, `settings.test.ts`, `learn.test.ts`, `autopilot.test.ts`); this document does not claim they pass.

### Verified (by automated tests on the author's machine)

- SMTP client against a local fake server: auth, UTF-8, header-injection guard, retry and give-up.
- HTTP mail sender (generic and Resend-shaped) against a local fake endpoint.
- `/api/health` fields, reset and verification flows, listing and apply flow, export and delete.
- Feed mappers against hand-written samples of each feed shape, pruning.
- Backups, upload and restore-on-boot against a local fake storage server (also run end to end through `index.ts` once).
- The LLM layer against local fake OpenAI-compatible and Ollama servers: URL normalisation in every shape, `auto` mode, re-probe, presets, the Gemini acknowledgement, redaction on the hosted path.
- Embedding fallbacks with a stub embedder; proxy-aware client IP.
- Live fetches to confirm response shapes: Remotive and Arbeitnow on 2026-12-02, and Greenhouse, Lever, Ashby and Jobicy on 2026-12-04.

### Not verified (never run, or no record that it was)

- The **Dockerfile** (including the entrypoint's root branch), **compose file**, **`render.yaml`**, **`fly.toml`**, the **Oracle cloud-init** and the **devcontainer**. No Docker and no cloud account were available.
- The **GitHub Actions workflow**.
- Delivery through a **real SMTP provider** (STARTTLS and implicit TLS) or a **real HTTP mail provider**, including Resend.
- Any **hosted LLM**. No key exists. Preset URLs and model ids come from research notes, and two base URLs (OpenRouter, Cerebras) were not confirmed on the vendors' pages.
- The real `@huggingface/transformers` model download and inference.
- Upload and restore against **real S3-compatible storage**.
- Running behind a **real reverse proxy**.
- **Load**: single process, SQLite, not load-tested.
- **Voice in production** (the microphone needs HTTPS).
- **Live readers** for SmartRecruiters, Recruitee, Teamtailor and Personio (the live check above did not list them), and whether all 173 seed boards still answer. A board that returns 404 three times is marked dead automatically.
- **Company claims** against real DNS and real websites (DNS TXT and the `.well-known` file).
- **Autopilot over days** of real use, and its email channel with a real mail provider.
