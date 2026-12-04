# Humpty & Dumpty

**Open-source hiring network with an AI agent on both sides. Free, self-hosted, consent-first.**

Independent project inspired by public descriptions of Jack & Jill. Not affiliated with them. MIT licensed.

## In 30 seconds

Most open-source job-search tools help only the candidate: score a posting, tailor a CV. This one also has the employer side, and it connects the two only with consent.

- **Humpty** is the candidate's agent. It interviews you by text or voice and builds a profile you can see and edit.
- **Dumpty** is the hiring manager's agent. It helps write a role brief and ranks candidates best-first, blind by default.
- They match people and roles. **Nobody is contacted until the candidate says yes**, and before that they see exactly what would be shared and what would not.
- One Node process and one SQLite file. No account anywhere. It runs on your machine, and the model is your choice (a local one, a hosted one, or the built-in rules brain with no model at all).

## What it will not do

- **No auto-submit.** It never applies to a job for you.
- **No outreach without a yes.** Nothing is sent to a candidate or an employer on someone's behalf. An intro goes out only after the candidate accepts it.
- **No phone-home.** There is no telemetry and no central server. The only outbound requests are the ones you turn on: public job boards, a model server you point it at, mail you configure, and the optional backup URL.
- **No invented facts.** Pay you did not state is never made up. An estimate is labelled and needs at least 3 similar postings.
- **No claim that it beats anything.** The numbers below are all it has measured, and they are small.

## What has been measured

From [docs/EVAL.md](docs/EVAL.md), run on the author's laptop on 2026-12-04. No human judged match quality.

| What | Result |
|---|---|
| Ranking, 26-job pool, 12 profiles, first machine-drafted labels | mean NDCG@5 0.966, mean precision@3 0.667 |
| Same ranking, second independent machine labeller | mean NDCG@5 0.972, mean precision@3 0.444 |
| Agreement between the two label sets (85 pairs) | 69% exact, 100% within one step, 87% same side of "relevant" |
| Reading a profile from one chat message, 45 fields, offline rules brain | 41 / 45, under 0.2 s per message |
| Same, local model `qwen3.5:4b` via Ollama on a 6 GB laptop GPU | 44 / 45, about 3.7 s per message |
| Names swapped on a profile, 190 comparisons | the score never moved |

Read these as a smoke check. The pool is small and synthetic, the labels were written by AI models, and five chat messages is not a benchmark. Not measured: Claude as the model, any hosted preset, real postings with real candidates, and whether intros lead to interviews. The bias-check caveats are in [docs/EVAL.md](docs/EVAL.md).

## Quick start

Needs Node 24+ (it uses `node:sqlite` and native TypeScript stripping).

```bash
git clone https://github.com/vaibhav4046/humpty-dumpty
cd humpty-dumpty
npm install
npm start
```

`npm start` runs `scripts/humpty.mjs`. It builds the web app if `web/dist` is missing, uses port 8787 (or the next free one up to 8806; set `PORT` to demand a specific one), keeps data in `./data` unless `HD_DATA_DIR` is set, prints the URL and opens nothing. It was run on Windows with Node 24 and answered `/api/health`. The package is not published to npm.

With Docker:

```bash
docker run -p 8787:8787 -v humpty-data:/data ghcr.io/vaibhav4046/humpty-dumpty:latest
```

The image is meant to be built by `.github/workflows/docker.yml` on a push to main or a `v*` tag. That workflow, the Dockerfile and `docker-compose.yml` have never been run (no Docker on the author's machine), and a first published package may need to be made public in GitHub's package settings. Until the image exists, build it yourself with `docker compose up -d --build`.

With no setup, the server uses a local [Ollama](https://ollama.com) if one answers, else an OpenAI-compatible server if `HD_LLM_URL` or `HD_LLM_PRESET` is set, else the built-in rules brain, and the app says which. On a fresh local install, 48 fictional jobs and 96 fictional candidates fill the screens (`HD_DEMO_DATA`). Turn them off for a public instance.

Developer commands:

| Command | What it does |
|---|---|
| `npm run dev` | API (`--watch`) and Vite dev server together (API on :8787, web on :5173) |
| `npm run build` | build the web app into `web/dist` |
| `npm start` | the launcher above: API and built web app on one port |
| `npm run start:server` | start the API only, no build step and no port search |
| `npm test` | server tests (`node:test`) and web tests (`vitest`) |
| `npm run typecheck` | `tsc --noEmit` for server and web |
| `npm run backup -w server` | write an SQLite snapshot to `data/backups` (keeps the newest 7) |
| `npm run eval -w server` | rank-quality check on a golden set; compares runs, does not measure real quality |
| `node scripts/discover-boards.mjs` | find more company job boards; writes a review file and never edits the seed list |

Free hosting that keeps your data (a free host plus a free off-host backup): [docs/FREE-HOSTING.md](docs/FREE-HOSTING.md).

## Agents, voice and other instances

Planned or in progress, not finished claims. Scope and status for each: [docs/ROADMAP.md](docs/ROADMAP.md).

- MCP server for agent tools: see [docs/ROADMAP.md](docs/ROADMAP.md).
- Voice: see [docs/ROADMAP.md](docs/ROADMAP.md).
- Federation between instances: see [docs/ROADMAP.md](docs/ROADMAP.md).

## Status

Early and unproven. The web app, matching, consent flow and job ingest exist and are covered by automated tests that run on the author's machine. What is missing:

- No hosted service and no network of users. A new instance has no employers and no candidates until you invite people.
- The Dockerfile, compose file, deploy templates, Docker publish workflow and the Cloudflare/Render free-hosting steps have never been run on a real host.
- No real mail provider, hosted model or real key was tried. Mail was tested against local fake servers only.
- Not load-tested: single process, SQLite.
- Security: the author attacked a local instance and wrote it up in [docs/SECURITY-FINDINGS.md](docs/SECURITY-FINDINGS.md), with the threat model in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md). That is the author's own testing, not an outside audit. To report a problem, see [SECURITY.md](SECURITY.md).

## What candidates get (Humpty)

- **Interview by voice or text.** Humpty asks what it needs and builds your profile as you talk. After each reply it shows what it understood, one line per change, each with an **Undo**.
- **Editable profile.** Change, clear or add any field yourself: title, years, level, skills, goals, dealbreakers, place, work mode, pay, sponsorship need, openness. Pay you did not state is never invented.
- **Start from your CV.** Paste CV text, preview exactly what was read, then apply. Contact details are stripped before parsing and the text is not stored. Pay, goals, dealbreakers and openness are never read from a CV.
- **Discoverability is opt-in.** New accounts are **not** visible to employers. You switch it on (and off) yourself.
- **Consent cards.** Every intro request shows the role, pay (stated, estimated and labelled, or not stated), your fit with reasons and gaps, and two lists: what will be shared (name, email, skills summary) and what will not (salary expectations, dealbreakers, goals, other roles you track, CV text). Nothing is shared until you accept. After a yes you can withdraw, but details already sent cannot be recalled.
- **Home and Explore.** Home digest, top matches, most recent roles, a Companies view and a role pane you can link to. Keyword search and filters for place, work mode, minimum pay, level and source, with sort by match, recent or pay. A count shows how many roles the rules hid and why (visa, dealbreaker, level, unrelated, passed, closed).
- **Honest matches.** A one-line "Humpty's take" built from the real match reasons. A visa-sponsorship filter based on posting wording only. Pay shown as stated, or as a labelled estimate from at least 3 similar postings. Thumbs up/down. When a profile edit moves a score, the role says why ("Because you removed GraphQL").
- **Tracker, mock interview and salary check.** A tracker board (Saved, Applied, Interviewing, Offer, Rejected), mock interview questions with feedback, and a pay benchmark from this server's own job list.
- **Per-user learning.** Your saves, passes, votes and applications nudge ranking by at most 6 points, only after 15 signals, only for you. See what it learned and delete it in Settings.
- **Settings.** Digest on/off (the server writes a match digest every `HD_DIGEST_HOURS` for profiles at least half complete, unless you turn it off). For autopilot: how often, minimum fit, in-app or email channel (email only if the server can send it), quiet hours with a time zone, and hide-older-than. Plus learning on/off.
- **Autopilot, off by default.** If you opt in, Humpty re-matches in the background and sends one grouped notification about new good matches. It never applies, asks for intros or contacts anyone for you.
- **Your data.** Download everything as JSON, or delete the account (hard delete).

## What employers get (Dumpty)

- **Create a role by chat** (describe it, or paste a job description) **or bring real jobs.** Paste a careers page or company domain. Dumpty finds the public job board behind it, previews the open roles, adopts the board and lets you open a brief from any of them.
- **Claim your company.** Prove you control the domain with a DNS TXT record on the domain, or a plain-text file at `/.well-known/humpty-verify.txt`. The line to publish is `humpty-verify=<secret>`, and the server gives you the secret. Claimed companies mark their roles as claimed.
- **Editable brief.** Criteria with a must-have flag and weight, version history with restore, open questions you can answer or skip.
- **Best-first shortlist, blind by default.** New roles hide names and current employer ("Candidate M.Q."). A candidate is revealed only after they accept an intro for that role. Each candidate shows a fit label (Excellent, Strong, Good, Partial), must-haves met, top reasons, gaps and the score per criterion. Candidate visa need is information only and never changes score or rank.
- **Save, pass, intro.** Save and pass teach the ranking. An intro request goes to the candidate's Humpty. The candidate sees a pitch, never your criteria or signals.
- **Pipeline board.** Stages: saved, intro requested, intro made, archived, hired, withdrawn. Intro stages move only through the consent flow.
- **List a role** on the candidate job board. Candidates see the summary and pitch only. Applying counts as their consent.
- **Fairness check, exclusion list, scheduling link, email digest, HMAC-signed webhooks** (and an optional Slack incoming webhook set by the operator).
- **Notification settings** (how often, in-app or email) are saved on the account. Role digests do not read them yet. Use "Send me a digest now" inside a role.

## Where jobs come from

- **173 seed boards** in `server/seed/boards.seed.json`: 105 Greenhouse, 38 Ashby, 15 Lever, 12 SmartRecruiters, 3 Recruitee. They are scanned in the background in batches, so a fresh install fills over time.
- **ATS readers** (public job-board endpoints): Greenhouse, Lever (and Lever EU), Ashby, SmartRecruiters, Recruitee, Teamtailor, Personio. Workable links are recognised but cannot be read yet.
- **Add boards** with `HD_BOARDS` (for example `greenhouse:gitlab,lever:spotify,ashby:ramp`), by editing the seed file, with `HD_BOARDS_URL` (a JSON list), or when an employer adopts their own board.
- **Aggregators:** Remotive, Arbeitnow and Jobicy. They are rate-limited per source and never appear on the guest-visible public job list (`GET /api/public/jobs` returns employer-sourced roles only).
- **Direct listings** from employers on this instance.
- **Housekeeping:** postings that leave a feed are closed, the same role seen in two sources is merged (the employer's own ATS wins), and opening a role checks that it is still live.
- **`HD_DEMO_DATA=auto|on|off`** controls the fictional demo jobs and candidates. `auto` shows them when the server binds to localhost or `NODE_ENV` is not `production`. `off` hides them and adds none.
- **`HD_LIVE_JOBS=off`** stops the background scanner and manual scans, so seed boards, feeds and `HD_BOARDS` are not fetched. Detecting and adopting a board in the employer screens still makes requests.

## Customize it

Every setting is an environment variable. Defaults below are read from `server/src/config.ts`. A longer explanation of each is in [docs/DEPLOY.md](docs/DEPLOY.md).

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | server port |
| `HD_HOST` | `127.0.0.1` | bind address (`0.0.0.0` behind a proxy or in a container) |
| `HD_DATA_DIR` | `./data` | where `humpty.db` lives |
| `HD_PUBLIC_URL` | `http://localhost:<PORT>` | base URL in emailed links |
| `HD_TRUST_PROXY` | `off` | `on` only behind your own reverse proxy (client IP, secure cookies, HSTS) |
| `HD_ADMIN_EMAIL` | empty | the operator's email. Empty means the first account ever created is the admin |
| `HD_DEMO_DATA` | `auto` | `auto`, `on`, `off`: fictional demo jobs and candidates |
| `HD_LLM` | `auto` | `auto`, `ollama`, `openai`, `off` |
| `HD_OLLAMA_URL` | `http://localhost:11434` | where `auto` looks for Ollama |
| `HD_LLM_URL` | `http://localhost:11434` | model server base URL |
| `HD_LLM_MODEL` | `qwen3.5:4b` | model id |
| `HD_LLM_KEY` | empty | bearer key for an OpenAI-compatible endpoint |
| `HD_LLM_PRESET` | empty | `groq`, `openrouter`, `gemini`, `cerebras` |
| `HD_LLM_CHAT_PATH` / `HD_LLM_MODELS_PATH` | `/v1/chat/completions` / `/v1/models` (a preset may differ) | endpoint paths; an empty models path skips the probe |
| `HD_LLM_ACK_PRIVACY` | empty | `1` = you read the hosted provider's data terms (required for the Gemini preset) |
| `HD_LLM_TIMEOUT_MS` | `45000` | model call timeout |
| `HD_EMBED` | `auto` | `auto`, `ollama`, `local`, `off` |
| `HD_EMBED_MODEL` | `all-minilm` | Ollama embedding model |
| `HD_EMBED_LOCAL_MODEL` | `Xenova/all-MiniLM-L6-v2` | in-process ONNX model |
| `HD_SMTP_URL` | empty | `smtps://user:pass@host:465` or `smtp://user:pass@host:587` |
| `HD_MAIL_HTTP_URL` / `HD_MAIL_HTTP_TOKEN` | empty / empty | email over HTTPS for hosts that block SMTP |
| `HD_MAIL_PROVIDER` | `generic` | `generic` JSON or `resend` |
| `HD_MAIL_FROM` | `Humpty & Dumpty <no-reply@localhost>` | From header |
| `HD_LIVE_JOBS` | `on` | pull public job sources; anything other than `on` stays offline |
| `HD_JOBSCAN_HOURS` | `24` | hours between scan cycles; 0 disables the recurring cycle |
| `HD_BOARDS` | empty | extra boards, `provider:token,...` |
| `HD_BOARDS_FILE` | `server/seed/boards.seed.json` | board registry seed |
| `HD_BOARDS_URL` | empty | optional URL of a shared board list (JSON), re-read every 6 hours |
| `HD_SCAN_FIRST_BATCH` / `HD_SCAN_BATCH` | `40` / `60` | boards scanned right after boot / per cycle |
| `HD_BOARD_MAX_JOBS` | `1000` | cap on jobs read from one board (reported as truncated) |
| `HD_CONTACT_URL` | the project's repository URL | put in the User-Agent of outbound job requests so providers can reach you; set your own |
| `HD_DIGEST_HOURS` | `24` | hours between email digests; 0 disables |
| `HD_AUTOPILOT_HOURS` | `1` | hours between autopilot runs (opt-in users only); 0 disables |
| `HD_SLACK_WEBHOOK` | empty | Slack incoming webhook that gets one line per pipeline event |
| `HD_BACKUP_HOURS` | `0` | automatic SQLite backups to `data/backups`; 0 = off |
| `HD_BACKUP_URL` / `HD_BACKUP_TOKEN` | empty | optional off-host copy (HTTPS PUT/GET); restored at boot only if the database is missing |

Also read: `NODE_ENV` (only through `HD_DEMO_DATA=auto`), `HD_SEED_INTRO_MS` (default `4000`, delay before a demo candidate "answers" an intro), and for the dev server only `HD_WEB_PORT` (default `5173`) and `HD_API` (default `http://localhost:8787`).

The operator can also change demo mode, sign-up on/off, scan cadence and enabled sources in the app (Settings, admin account only). See [docs/API-SETTINGS.md](docs/API-SETTINGS.md).

### The brain (LLM)

- **`HD_LLM=auto`** (default): local Ollama if it answers and has the model, else an OpenAI-compatible endpoint if you set `HD_LLM_URL` or `HD_LLM_PRESET`, else the rules brain. It re-checks every few minutes.
- **`ollama`**: native Ollama API at `HD_LLM_URL`. **`openai`**: any OpenAI-compatible server only (llama.cpp, LM Studio, vLLM, a hosted API). **`off`**: rules brain only.
- **Presets** `groq`, `openrouter`, `gemini`, `cerebras` fill in the base URL, paths and a privacy warning. You still give the key and, for three of them, the model. They came from research notes and were never tried with a real key.
- **Privacy guard.** When the endpoint is not a private host (or a preset is used), every message is scrubbed first: emails, links, phone numbers and "my name is ..." become placeholders. This is regex-based and best effort, so it will miss some things. A local Ollama gets text unchanged.
- If the model is cold or slow, the reply falls back to the rules brain after 12 seconds.

### Embeddings

`HD_EMBED=auto` tries Ollama (`all-minilm`), then an in-process ONNX model if `@huggingface/transformers` is installed, then plain TF-IDF. The Docker image does not include that package, so it uses Ollama or TF-IDF.

### Email

Without `HD_SMTP_URL` or `HD_MAIL_HTTP_URL`, every email stays in the in-app Outbox, and password-reset and confirmation links are printed to the server log instead. Once real mail is on, new accounts must confirm their email before they can list a role, apply or be introduced. Failed sends retry every 15 seconds, up to five times.

## How it compares

This compares design choices, not measured quality. I did not use or test the other product beyond its public pages, so I make no claims about how well it works.

**Where this project is stronger by design**

- **Self-hostable.** One Node process and one SQLite file. You run it, on hardware you choose.
- **Open source** (MIT). Read it, change it, fork it.
- **Consent first, in plain words.** Every intro shows what will be shared and what will not before the candidate decides.
- **Blind by default** on the employer side, with names revealed only after a yes.
- **Transparent scoring.** Weights are in the code and below. Every match shows its reasons and gaps. A fairness check shows that shuffling names does not change scores.
- **No lock-in.** Export your data as JSON. State is a single SQLite file you can copy.
- **Customizable.** Every knob is an environment variable. You pick the model, the mail path, the job sources and the demo data.

**Where it is not equal**

- **No hosted service.** There is nothing to sign up for. You, or someone you trust, must run it.
- **No existing network.** A new instance has no employers and no candidates. Roles can come from public boards. People have to be invited.
- **No recruiter humans.** It is software only. Nobody reviews or places candidates for you.
- **AI quality depends on the model you plug in.** Without a model it is a rules-based interviewer. A 4B local model is fluent but sometimes odd. A better hosted model brings privacy costs.
- **Email needs SMTP (or an HTTPS mail service) configured.** Otherwise mail stays in the in-app Outbox.
- **Not hardened for scale.** Single process, SQLite, never load-tested.

## How it works

```
web (React 19, Vite)  ──/api──▶  server (Hono, node:sqlite)
  pixel kit (canvas)               auth · repo · matching · brain · ingest
  voice engine (browser)           LLM (Ollama / OpenAI-compatible, optional)
```

- **Brain** (`server/src/brain`): a deterministic interviewer (a state machine over the fields to learn) plus heuristic extraction. With an LLM, it streams the reply and a second JSON call extracts facts, validated with zod and merged.
- **Matching** (`server/src/matching.ts`): for a candidate, a job scores skills 34%, semantic 18%, level 18%, place 10%, pay 10%, goals 10%. Then dealbreakers, votes and the bounded learned adjustment apply. A role two or more levels below you is capped at 30 and hidden. A role two or more levels above is capped at 44. For an employer, a candidate scores 62% weighted criteria (with brief-skill coverage), 16% level, 10% place, 12% pay. One failed must-have steps the label down. Two or more cap it at Partial. People marked "not looking" are left out. The matcher never reads names.
- **Consent** (`server/src/services.ts`, `server/src/consent.ts`): Dumpty requests, Humpty asks. Contact details go out only after a yes. Demo candidates are answered by a simulated Humpty a few seconds later.
- **Ingest** (`server/src/ingest`): board registry, polite per-host fetching (one request at a time per host, a gap between requests, back-off on 429/5xx), robots.txt checked when reading a careers page, ATS mappers, aggregator feeds, dedupe, liveness check, DNS/file company claims.
- **Voice** (`web/src/voice`): Silero VAD, Whisper (worker) or browser speech recognition, Kokoro (worker) or browser TTS, sentence-streamed with barge-in. Turn detection is a heuristic behind an `EndpointingPolicy` interface.
- **Pixel kit** (`web/src/pixel`): small palette, integer-scaled canvas scenes, sprites for both characters, bundled fonts (no CDN).
- **Security:** scrypt passwords, httpOnly SameSite cookie, JSON-only mutations (CSRF guard), login rate limiting, per-owner checks, webhook SSRF guard, signed deliveries.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Route index: [docs/API.md](docs/API.md).

## Deploy

Pick a host from the comparison in [docs/DEPLOY.md](docs/DEPLOY.md#2-where-to-host-it-honest-comparison). In short: persistent, always-on and free means Oracle Always Free (idle instances can be reclaimed) or hardware you own. Fly and Render need a few dollars a month for a disk. Render's free tier loses the database on every restart; [docs/FREE-HOSTING.md](docs/FREE-HOSTING.md) pairs it with a free off-host backup (not run on a real host). Codespaces is for demos.

| Host | Template | Disk for SQLite |
|---|---|---|
| Any machine with Docker, Raspberry Pi | `docker-compose.yml` | yes |
| Oracle Cloud Always Free | `deploy/oracle/cloud-init.yaml` | yes |
| Fly.io | `fly.toml` | volume (paid) |
| Render | `render.yaml` | paid disk only |
| GitHub Codespaces | `.devcontainer/devcontainer.json` | with the codespace (dev/demo) |

**Untested:** the Dockerfile, compose file and all four templates were written without Docker or a cloud account and have never been run. No hosted LLM and no real email provider was tried either. See the verified / not verified list in [docs/DEPLOY.md](docs/DEPLOY.md#11-what-is-verified-and-what-is-not).

For a public instance, set `HD_DEMO_DATA=off`, `HD_ADMIN_EMAIL`, `HD_PUBLIC_URL` and `HD_TRUST_PROXY=on` (behind your proxy), and configure mail.

## Tests

```powershell
npm test          # server (node:test) + web (vitest)
npm run typecheck
```

The CI workflow (`.github/workflows/ci.yml`) runs typecheck, tests and build. Whether it passes on GitHub is unverified.

## Where the idea came from

This is an independent project inspired by public descriptions of Jack & Jill. It is not affiliated with them. Nobody on this project has seen their code, prompts, models or data, and no proprietary code or assets were used. The design comes from their public marketing pages and docs plus the open-source parts used here. The hiring side was designed from public information, not observed directly.

## Honest limits

- Demo jobs and candidates are **synthetic**. Real jobs come from public boards and feeds, which can change, block or rate-limit at any time.
- Employers only see candidates who signed up on **this** instance and switched discoverability on. A new instance has none.
- Turn detection is **heuristic**, not a trained model.
- Without an LLM the interviewer is rules-based: fine on structured answers, weak on nuance.
- Without Ollama or the optional in-process model, semantic scoring is TF-IDF.
- Salary benchmarks and pay estimates come from this app's own job list and are directional. An estimate needs at least 3 comparable postings and is always labelled.
- Visa detection is wording-based (regex over the posting). "Visa not mentioned" is the honest default. Always confirm with the employer. No company funding or growth data is shown.
- The first account on an instance is the admin unless `HD_ADMIN_EMAIL` is set.
- Voice needs a browser with microphone permission and, in production, HTTPS. Whisper and Kokoro download model weights on first use.
- Not load-tested. Single-process SQLite.
- SMTP and HTTP mail were tested against local fake servers only, not a real provider.
- Getting people to switch is a distribution problem code cannot solve: it needs a running instance, a model behind it, real employers posting roles and people who hear about it.

---

Independent project inspired by public descriptions of Jack & Jill; not affiliated with them. MIT licensed.
