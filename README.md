# Humpty & Dumpty

[![ci](https://github.com/vaibhav4046/humpty-dumpty/actions/workflows/ci.yml/badge.svg)](https://github.com/vaibhav4046/humpty-dumpty/actions/workflows/ci.yml)
[![security](https://github.com/vaibhav4046/humpty-dumpty/actions/workflows/security.yml/badge.svg)](https://github.com/vaibhav4046/humpty-dumpty/actions/workflows/security.yml)
[![docker](https://github.com/vaibhav4046/humpty-dumpty/actions/workflows/docker.yml/badge.svg)](https://github.com/vaibhav4046/humpty-dumpty/actions/workflows/docker.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![MCP server](https://img.shields.io/badge/MCP-server-informational.svg)](docs/MCP.md)
[![Self-hostable](https://img.shields.io/badge/self--hostable-one%20Node%20process%20%2B%20SQLite-informational.svg)](docs/DEPLOY.md)

**Open-source hiring network with an AI agent on both sides. Free, self-hosted, consent-first.**

Independent project inspired by public descriptions of Jack & Jill. Not affiliated with them. MIT licensed.

## Why this exists

The popular open-source job-search tools I looked at on 2026-12-04 ([career-ops](https://github.com/career-ops-hq/career-ops), [ai-job-search](https://github.com/ai-job-search-dev/ai-job-search), [Resume-Matcher](https://github.com/srbhr/Resume-Matcher)) work for the candidate only. Jack & Jill, the one I looked at, is closed and hosted. I found no open-source project that does both sides (I searched GitHub for "open source ats", "job board open source" and "recruiting agent" and found none that serves both candidates and employers, as far as I could tell; see [docs/ROADMAP.md](docs/ROADMAP.md); I may have missed some).

This project is an attempt at that gap: an agent for the candidate and an agent for the hiring manager, that you can read, run on your own machine and keep your data in, and that connects the two only with the candidate's consent. It is early. It has no users yet, and the measurements below are small. Whether it is useful to anyone is the open question.

## In 30 seconds

Most open-source job-search tools help only the candidate: score a posting, tailor a CV. This one also has the employer side, and it connects the two only with consent.

- **Humpty** is the candidate's agent. It interviews you by text or voice and builds a profile you can see and edit.
- **Dumpty** is the hiring manager's agent. It helps write a role brief and ranks candidates best-first, blind by default.
- They match people and roles. **Nobody is contacted until the candidate says yes**, and before that they see exactly what would be shared and what would not.
- One Node process and one SQLite file. No sign-up with any outside service; accounts live in your own SQLite file. It runs on your machine, and the model is your choice (a local one, a hosted one, or the built-in rules brain with no model at all).
- Speaks MCP: 28 tools and 2 workflow prompts. Tested with the official MCP SDK client over HTTP and stdio; the setup snippets for Claude Code, Claude Desktop and Cursor follow their docs but those apps were not driven. A client can search jobs, edit your profile or request an intro for you, under the same consent rules ([docs/MCP.md](docs/MCP.md)).
- Bring your own model: each user can connect their own Claude key (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`) or an OpenAI-compatible endpoint; the key is encrypted at rest (AES-256-GCM, key file outside the database) and never shown again. Tested with fake providers only; no real provider was called.
- REST API with personal access tokens (read or write scope), OpenAPI at `/api/openapi.json`.

## What it will not do

- **No auto-submit.** It never applies to a job for you.
- **No outreach without a yes.** It never applies to a job or contacts anyone without the person's yes. An intro goes out only after the candidate accepts it.
- **No phone-home.** There is no telemetry and no central server. Outbound requests: public job boards are fetched by default (`HD_LIVE_JOBS=off` stops it), voice model weights download on first use of voice, plus a model server, mail or webhooks you add; federation peers and the optional backup URL are also yours to add.
- **No invented facts.** Pay you did not state is never made up. An estimate is labelled and needs at least 3 similar postings. CV tailoring runs a check that strips any number, name, skill or claim not in your own CV.
- **No claim that it beats anything.** The numbers below are all it has measured, and they are small.

## Status: what is built and tested, and what is not

"Tested" means automated tests on the author's machine, and CI on GitHub where stated. Nothing here has been used by real candidates or employers yet.

| Area | Status | Evidence |
|---|---|---|
| Candidate app (chat, editable profile, CV import, explore, tracker, consent cards, mock interview, salary check; achievements kept per job, and the tailored CV uses only them; follow-up dates and nudges; autopilot can pre-draft tailored CVs for review and never sends; outreach drafts for job-board roles) | Built, tested | Server and web tests; first-time-user run in [docs/research/humpty-user-audit.md](docs/research/humpty-user-audit.md) |
| Employer app (role by chat or from a pasted job description, brief, blind shortlist, pipeline with screen / interview / offer / hired stages, event history, allowed-move rules, candidates always told the outcome, and funnel numbers; roles from a pasted job description or the employer's own job board; intro requests to real candidates require a verified company domain; claim a company) | Built, tested | Same, plus `server/src/pipeline.test.ts` |
| CV upload | PDF/DOCX read in the browser (the file is never uploaded); real .docx untested. File readers tested with fakes; the parser is tested on Humpty's own tailored CV in PDF line shape | `web/src/pages/humpty/jobhunt.test.ts`, `server/src/cv.test.ts` |
| Your own model (Claude key or OpenAI-compatible) | Built, tested with fake providers; no real provider called | `server/src/userllm.test.ts`, [docs/BYO-MODEL.md](docs/BYO-MODEL.md) |
| Job search speed | About 0.3 s warm at 5,000 jobs, measured once on the author's laptop. Not measured elsewhere | |
| REST API with personal access tokens | Built, tested (`server/src/rest-bearer.test.ts`); OpenAPI at `/api/openapi.json` | [docs/API.md](docs/API.md) |
| Matching and fairness check | Built, tested | `server/src/matching*.test.ts`, [docs/EVAL.md](docs/EVAL.md) |
| Consent rules | Built, tested | `server/src/security.api.test.ts`, `server/src/mcp/mcp.test.ts` (a declined intro; an intro request that waits for the candidate) |
| Job ingest: 7 ATS readers, 3 aggregator feeds, 173 seed boards | Built. Mappers tested on fixtures. Greenhouse, Lever, Ashby and Jobicy were also checked live on 2026-12-04; SmartRecruiters, Recruitee, Teamtailor and Personio were not | [docs/DEPLOY.md](docs/DEPLOY.md#11-what-is-verified-and-what-is-not) |
| MCP server (28 tools: 16 for candidates, 15 for employers, 3 shared; plus 10 admin-only tools listed just for the server admin; 2 workflow prompts; same tokens work as Bearer on the REST API, read or write scope, OpenAPI at `/api/openapi.json`) | Built, tested with the official SDK client over HTTP and stdio. The setup snippets for Claude Code, Claude Desktop and Cursor follow their docs, but those apps were not driven | [docs/MCP.md](docs/MCP.md) |
| CV tailoring with a fabrication check, fit advice, "is this posting still open", PDF export | Built, tested with fakes. Not measured with a real model | `server/src/tailor*.test.ts`, `fit.test.ts`, `postings.test.ts`, `pdf.test.ts` |
| Audit log of automated decisions (hash-chained) | Built, tested. Groundwork for the EU AI Act, not compliance | [docs/COMPLIANCE.md](docs/COMPLIANCE.md) |
| Federation between instances | Built, tested with two in-process instances. Never run between two real servers | [docs/FEDERATION.md](docs/FEDERATION.md) |
| Voice (Silero VAD, Whisper, Kokoro, barge-in) | Code and unit tests (118 voice tests), loaded in a browser without audio. **Never run with a real microphone. The 1.5 s target (end of speech to first audio) is not met on the one machine measured** | [docs/VOICE.md](docs/VOICE.md) |
| Claude as the model (`HD_LLM=claude`) | Built, tested only against a fake client. No real key was used | `server/src/llm.claude.test.ts`, [docs/EVAL.md](docs/EVAL.md) |
| Hosted model presets (Groq, OpenRouter, Gemini, Cerebras) | Built, never tried with a real key | [docs/DEPLOY.md](docs/DEPLOY.md) |
| Security | Author's own testing (three passes): 18 findings fixed with tests, 12 open and listed. Not an outside audit | [docs/SECURITY-FINDINGS.md](docs/SECURITY-FINDINGS.md), [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md) |
| CI | Typecheck, tests and web build pass on GitHub for the latest `main` (2026-12-04); `npm audit`, gitleaks and CodeQL jobs also pass | [Actions](https://github.com/vaibhav4046/humpty-dumpty/actions) |
| Docker image | The workflow builds it, starts it, checks `/api/health` and pushes `ghcr.io/vaibhav4046/humpty-dumpty` (passed on 2026-12-04). The package is **private** on GHCR for now (anonymous pull was denied when checked), so `docker pull` fails until it is made public | `.github/workflows/docker.yml` |
| Render free plan | Deployed once on 2026-12-04, first build healthy. Free tier loses the database on restart; the off-host backup Worker is written, not deployed | [docs/GO-LIVE.md](docs/GO-LIVE.md), [docs/FREE-HOSTING.md](docs/FREE-HOSTING.md) |
| `docker-compose.yml`, Fly, Oracle cloud-init, Codespaces | Written, never run | [docs/DEPLOY.md](docs/DEPLOY.md) |
| Real mail provider | Not tried. Mail was tested against local fake servers only | [docs/DEPLOY.md](docs/DEPLOY.md) |
| Load | Not tested. Single process, SQLite | |
| Human-labelled match-quality set | Planned. Today's labels were written by AI models | [docs/ROADMAP.md](docs/ROADMAP.md) phase 3 |
| Real users, employers, a network | None yet. A new instance has no employers and no candidates until you invite people | |
| npm package (`npx humpty-dumpty`) | Planned. The package is not published | [docs/ROADMAP.md](docs/ROADMAP.md) phase 0 |
| Demo video or GIF | Not made yet | |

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
npm ci
node scripts/humpty.mjs        # the same as `npm start`
```

The launcher builds the web app if `web/dist` is missing, uses port 8787 (or the next free one up to 8806; set `PORT` to demand a specific one), keeps data in `./data` unless `HD_DATA_DIR` is set, prints the URL and opens nothing. The author ran it on Windows with Node 24 and it answered `/api/health`; it has not been run on Linux or macOS by hand (CI builds and tests on Linux). The package is not published to npm.

With no setup (`HD_LLM=auto`), the server uses Claude if `ANTHROPIC_API_KEY` is set, else a local [Ollama](https://ollama.com) if one answers, else an OpenAI-compatible server if `HD_LLM_URL` or `HD_LLM_PRESET` is set, else the built-in rules brain, and the app says which (`GET /api/health`). On a fresh local install, 48 fictional jobs and 96 fictional candidates fill the screens (`HD_DEMO_DATA`). Turn them off for a public instance.

### Docker

The image package is private until the owner makes it public, so `docker run` fails with "denied" for now. Build it yourself with `docker compose up -d --build` (the compose file has not been run; the Dockerfile has, in CI).

```bash
docker run -p 8787:8787 -v humpty-data:/data ghcr.io/vaibhav4046/humpty-dumpty:latest
```

`.github/workflows/docker.yml` built, health-checked and pushed this image on 2026-12-04.

### Connect an AI tool (MCP)

Create a token in the app (**Account**, then **Connect an AI tool (MCP)**), then for Claude Code:

```bash
claude mcp add --transport http humpty-dumpty http://localhost:8787/api/mcp --header "Authorization: Bearer hdp_YOUR_TOKEN"
```

Cursor and Claude Desktop (stdio) snippets, the tool list, and the security notes are in [docs/MCP.md](docs/MCP.md). Tools can read, edit your own profile and tracker, and (with an explicit human confirmation) answer or request an intro. None contacts anyone by itself. Treat a token like a password.

### Voice

Click the talk button in the chat. Everything runs in the browser: Silero VAD, then Whisper (on-device model) or the browser's own speech recognition, and the browser's voice by default (Kokoro is an opt-in checkbox because it was slower than real time on the one machine measured). First use downloads the Whisper tiny.en weights (about 39 MB, from Hugging Face) and about 44 MB of runtime files (from your own server), with a notice first, and you can opt out. It needs microphone permission and, off localhost, HTTPS. Typing always works. Full status, including what was never tested with a real microphone: [docs/VOICE.md](docs/VOICE.md).

### Developer commands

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

Free hosting that keeps your data (a free host plus a free off-host backup): [docs/FREE-HOSTING.md](docs/FREE-HOSTING.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

## What candidates get (Humpty)

- **Interview by voice or text.** Humpty asks what it needs and builds your profile as you talk. After each reply it shows what it understood, one line per change, each with an **Undo**.
- **Editable profile.** Change, clear or add any field yourself: title, years, level, skills, goals, dealbreakers, place, work mode, pay, sponsorship need, openness. Pay you did not state is never invented.
- **Start from your CV.** Paste CV text, preview exactly what was read, then apply. Contact details are stripped before parsing and the text is not stored. Pay, goals, dealbreakers and openness are never read from a CV.
- **Discoverability is opt-in.** New accounts are **not** visible to employers. You switch it on (and off) yourself.
- **Consent cards.** Every intro request shows the role, pay (stated, estimated and labelled, or not stated), your fit with reasons and gaps, and two lists: what will be shared (name, email, skills summary) and what will not (salary expectations, dealbreakers, goals, other roles you track, CV text). Nothing is shared until you accept. After a yes you can withdraw, but details already sent cannot be recalled.
- **Home and Explore.** Home digest, top matches, most recent roles, a Companies view and a role pane you can link to. Keyword search and filters for place, work mode, minimum pay, level and source, with sort by match, recent or pay. A count shows how many roles the rules hid and why (visa, dealbreaker, level, unrelated, passed, closed).
- **Honest matches.** A one-line "Humpty's take" built from the real match reasons. A visa-sponsorship filter based on posting wording only. Pay shown as stated, or as a labelled estimate from at least 3 similar postings. Thumbs up/down. When a profile edit moves a score, the role says why ("Because you removed GraphQL").
- **Tracker, mock interview and salary check.** A tracker board (Saved, Applied, Interviewing, Offer, Rejected), mock interview questions with feedback, and a pay benchmark from this server's own job list.
- **Apply tools, drafts only.** Check whether a posting is still open (it says how sure it is and never guesses "closed"), get a plain apply / stretch / skip with reasons, draft a tailored CV and cover letter (a check strips any number, name, skill or claim that is not in your own CV), and export a PDF. Nothing is submitted or sent. Tested with fakes; not measured with a real model.
- **Per-user learning.** Your saves, passes, votes and applications nudge ranking by at most 6 points, only after 15 signals, only for you. See what it learned and delete it in Settings.
- **Settings.** Digest on/off (the server writes a match digest every `HD_DIGEST_HOURS` for profiles at least half complete, unless you turn it off). For autopilot: how often, minimum fit, in-app or email channel (email only if the server can send it), quiet hours with a time zone, and hide-older-than. Plus learning on/off.
- **Autopilot, off by default.** If you opt in, Humpty re-matches in the background and sends one grouped notification about new good matches. It never applies, asks for intros or contacts anyone for you.
- **Your data.** Download everything as JSON, or delete the account (hard delete).

## What employers get (Dumpty)

- **Create a role by chat** (describe it, or paste a job description) **or bring real jobs.** Paste a careers page or company domain. Dumpty finds the public job board behind it, previews the open roles, adopts the board and lets you open a brief from any of them.
- **Claim your company.** Prove you control the domain with a DNS TXT record on the domain, or a plain-text file at `/.well-known/humpty-verify.txt`. The line to publish is `humpty-verify=<secret>`, and the server gives you the secret. Claimed companies mark their roles as claimed.
- **Editable brief.** Criteria with a must-have flag and weight, version history with restore, open questions you can answer or skip.
- **Best-first shortlist, blind by default.** New roles hide names and current employer ("Candidate M.Q."). A candidate is revealed only after they accept an intro for that role. Each candidate shows a fit label (Excellent, Strong, Good, Partial), must-haves met, top reasons, gaps and the score per criterion. Candidate visa need is information only and never changes score or rank.
- **Save, pass, intro.** Save and pass teach the ranking. An intro request goes to the candidate's Humpty. The candidate sees a pitch, never your criteria or signals. Passing on someone whose intro is still waiting withdraws the request, so they can no longer accept it.
- **Pipeline board.** Stages: saved, intro requested, intro made, screen, interview, offer, hired, archived, withdrawn. Intro stages move only through the consent flow; screen, interview and offer only after the candidate said yes. A candidate who heard about the role is told when they are archived or hired, with an optional note meant for them. Funnel per role from the stage log.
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
| `HD_LLM` | `auto` | `auto`, `ollama`, `openai`, `claude`, `off` |
| `ANTHROPIC_API_KEY` | empty | key for Claude (read by the official SDK, never stored). With `HD_LLM=auto`, a key makes Claude the first choice |
| `HD_CLAUDE_MODEL` / `HD_CLAUDE_EFFORT` | `claude-opus-5-5` / `low` | Claude model id and effort (`low` to `max`) |
| `HD_OLLAMA_URL` | `http://localhost:11434` | where `auto` looks for Ollama |
| `HD_LLM_URL` | `http://localhost:11434` | model server base URL |
| `HD_LLM_MODEL` | `qwen3.5:4b` | model id |
| `HD_LLM_KEY` | empty | bearer key for an OpenAI-compatible endpoint |
| `HD_LLM_PRESET` | empty | `groq`, `openrouter`, `gemini`, `cerebras` |
| `HD_LLM_CHAT_PATH` / `HD_LLM_MODELS_PATH` | `/v1/chat/completions` / `/v1/models` (a preset may differ) | endpoint paths; an empty models path skips the probe |
| `HD_LLM_ACK_PRIVACY` | empty | `1` = you read the hosted provider's data terms (required for the Gemini preset) |
| `HD_LLM_TIMEOUT_MS` | `45000` | model call timeout |
| `HD_SECRET_KEY` | empty | 32 random bytes, base64 (`openssl rand -base64 32`): encrypts the model keys people save. Empty = a key file `secret.key` in `HD_DATA_DIR`. Set it on hosts with an ephemeral disk, or saved keys must be re-entered after a restart (docs/BYO-MODEL.md) |
| `HD_ALLOW_PRIVATE_LLM` | `off` | `on` lets a person's own model URL point at a private or loopback address (a LAN Ollama). Leave off on a public server |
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
| `HD_SEARCH_MAX_JOBS` | `8000` | search and feeds use only the newest N open roles, so memory stays bounded; raise it on bigger hosts, 0 = no cap |
| `HD_CONTACT_URL` | the project's repository URL | put in the User-Agent of outbound job requests so providers can reach you; set your own |
| `HD_DIGEST_HOURS` | `24` | hours between email digests; 0 disables |
| `HD_AUTOPILOT_HOURS` | `1` | hours between autopilot runs (opt-in users only); 0 disables |
| `HD_SLACK_WEBHOOK` | empty | Slack incoming webhook that gets one line per pipeline event |
| `HD_BACKUP_HOURS` | `0` | automatic SQLite backups to `data/backups`; 0 = off |
| `HD_BACKUP_URL` / `HD_BACKUP_TOKEN` | empty | optional off-host copy (HTTPS PUT/GET); restored at boot only if the database is missing |
| `HD_FEDERATION` | on | `off` turns the federation feed, inbox and pulling off ([docs/FEDERATION.md](docs/FEDERATION.md)) |
| `HD_FEDERATION_HOURS` | `6` | hours between pulls from peers an admin added; `0` disables the timer |
| `HD_INSTANCE_NAME` | host of `HD_PUBLIC_URL` | the name shown to federation peers |

For the MCP stdio relay only (`server/src/mcp-stdio.ts`): `HD_URL` (default `http://localhost:8787`) and `HD_TOKEN` (required). Also read: `NODE_ENV` (only through `HD_DEMO_DATA=auto`), `HD_SEED_INTRO_MS` (default `4000`, delay before a demo candidate "answers" an intro), and for the dev server only `HD_WEB_PORT` (default `5173`) and `HD_API` (default `http://localhost:8787`).

The operator can also change demo mode, sign-up on/off, scan cadence and enabled sources in the app (Settings, admin account only). See [docs/API-SETTINGS.md](docs/API-SETTINGS.md).

### The brain (LLM)

- **`HD_LLM=auto`** (default): Claude if `ANTHROPIC_API_KEY` is set, else local Ollama if it answers and has the model, else an OpenAI-compatible endpoint if you set `HD_LLM_URL` or `HD_LLM_PRESET`, else the rules brain. It re-checks every few minutes. (`docs/DEPLOY.md` section 5 still lists the older order without Claude; the code is the source of truth.)
- **`ollama`**: native Ollama API at `HD_LLM_URL`. **`openai`**: any OpenAI-compatible server only (llama.cpp, LM Studio, vLLM, a hosted API). **`claude`**: Claude through the official SDK, needs `ANTHROPIC_API_KEY` (tested only against a fake client; no real key was used). **`off`**: rules brain only.
- **Presets** `groq`, `openrouter`, `gemini`, `cerebras` fill in the base URL, paths and a privacy warning. You still give the key and, for three of them, the model. They came from research notes and were never tried with a real key.
- **Privacy guard.** When the endpoint is not a private host (or a preset or Claude is used), every message is scrubbed first: emails, links, phone numbers and "my name is ..." become placeholders. This is regex-based and best effort, so it will miss some things. A local Ollama gets text unchanged.
- If the model is cold or slow, the reply falls back to the rules brain after 12 seconds.

### Embeddings

`HD_EMBED=auto` tries Ollama (`all-minilm`), then an in-process ONNX model if `@huggingface/transformers` is installed, then plain TF-IDF. The Docker image does not include that package, so it uses Ollama or TF-IDF.

### Email

Without `HD_SMTP_URL` or `HD_MAIL_HTTP_URL`, every email stays in the in-app Outbox, and password-reset and confirmation links are printed to the server log instead. Once real mail is on, new accounts must confirm their email before they can list a role, apply or be introduced. Failed sends retry every 15 seconds, up to five times.

## How it compares

This compares design choices, not measured quality. I did not use or test the other products beyond their public pages and READMEs, so I make no claims about how well they work. Facts about other projects were read from their public READMEs and GitHub pages on 2026-12-04. Star counts are as of that date.

| | Humpty & Dumpty | Closed and hosted (Jack & Jill, as described in press) | Candidate-only open tools (career-ops, ai-job-search, Resume-Matcher) |
|---|---|---|---|
| Who it serves | Candidates and employers | Candidates (Jack) and employers (Jill), per [TechCrunch](https://techcrunch.com/2025/10/16/jack-jill-raises-50-million-to-bring-conversational-ai-to-job-hunting) | Candidates. Their READMEs describe no employer side |
| Source code | MIT, public | No public repository found (GitHub search, 2026-12-04) | MIT (career-ops, ai-job-search), Apache-2.0 (Resume-Matcher) |
| Where it runs | Your machine or your host. There is no hosted instance of ours | The company's service | Your machine: career-ops in an AI CLI, ai-job-search on Claude Code, Resume-Matcher as a local app or Docker container |
| Network of users | None yet | A live platform (usage figures are the company's own; not checked here) | None: single-user tools, though with large followings (stars below) |
| Pricing | Free. You pay for your own hosting and any hosted model | Takes a commission on each successful hire, per TechCrunch | Free. ai-job-search needs Claude Code, which its README says has no free tier |
| Agent integration (MCP) | MCP server, 28 tools and 2 prompts ([docs/MCP.md](docs/MCP.md)) | Not checked | Resume-Matcher README describes an MCP server; career-ops and ai-job-search READMEs do not mention serving one |
| Data and account | One SQLite file you hold, JSON export, hard delete. No account with us | Not checked | career-ops README: no telemetry and no backend of theirs. Resume-Matcher README: no account, SQLite file |
| Contact with a person | Only after the candidate accepts an intro | Not checked | Drafts only. career-ops README: it never submits, "you press Submit" |

| Open project | Stars (2026-12-04) | Licence | What its README says it is |
|---|---|---|---|
| [career-ops](https://github.com/career-ops-hq/career-ops) | 86,507 | MIT | Job search agent that runs locally in AI CLIs: scores jobs against your CV, tailors CV and cover letter, interview prep, tracker. Never submits |
| [ai-job-search](https://github.com/ai-job-search-dev/ai-job-search) | 74,564 | MIT | Job application framework built on Claude Code: evaluate postings, tailor CVs, cover letters, interview prep |
| [Resume-Matcher](https://github.com/srbhr/Resume-Matcher) | 29,515 | Apache-2.0 | Self-hosted resume tailoring app (FastAPI, Next.js, SQLite) with many LLM providers and an MCP server |
| Humpty & Dumpty | 0 | MIT | This repository, made public recently |

**Where this project is stronger by design**

- **The employer side, with consent.** Every intro shows what will be shared and what will not before the candidate decides, and names stay blind until a yes.
- **Self-hostable and open.** One Node process and one SQLite file. Read it, change it, fork it.
- **Transparent scoring.** Weights are in the code and below. Every match shows its reasons and gaps. A fairness check shows that shuffling names does not change scores.
- **No lock-in.** Export your data as JSON. State is a single SQLite file you can copy.
- **Customizable.** Every knob is an environment variable. You pick the model, the mail path, the job sources and the demo data.

**Where it is not equal**

- **The candidate-only tools are far ahead on adoption, contributors, polish and track record.** The career-ops README alone reports 800+ contributors and public hired stories. This project has none of that yet.
- **No hosted service.** There is nothing to sign up for. You, or someone you trust, must run it.
- **No existing network.** A new instance has no employers and no candidates. Roles can come from public boards. People have to be invited. Federation lets instances share, but no real instance is running.
- **No recruiter humans.** It is software only. Nobody reviews or places candidates for you.
- **AI quality depends on the model you plug in.** Without a model it is a rules-based interviewer. A 4B local model is fluent but sometimes odd. A better hosted model brings privacy costs.
- **Email needs SMTP (or an HTTPS mail service) configured.** Otherwise mail stays in the in-app Outbox.
- **Not hardened for scale.** Single process, SQLite, never load-tested.

## How it works

```
web (React 19, Vite)  ──/api──▶  server (Hono, node:sqlite)
  pixel kit (canvas)               auth · repo · matching · brain · ingest
  voice engine (browser)           LLM (Ollama / Claude / OpenAI-compatible, optional)
```

- **Brain** (`server/src/brain`): a deterministic interviewer (a state machine over the fields to learn) plus heuristic extraction. With an LLM, it streams the reply and a second JSON call extracts facts, validated with zod and merged.
- **Matching** (`server/src/matching.ts`): for a candidate, a job scores skills 34%, semantic 18%, level 18%, place 10%, pay 10%, goals 10%. Then dealbreakers, votes and the bounded learned adjustment apply. A role two or more levels below you is capped at 30 and hidden. A role two or more levels above is capped at 44. For an employer, a candidate scores 62% weighted criteria (with brief-skill coverage), 16% level, 10% place, 12% pay. One failed must-have steps the label down. Two or more cap it at Partial. People marked "not looking" are left out. The matcher never reads names.
- **Consent** (`server/src/services.ts`, `server/src/consent.ts`): Dumpty requests, Humpty asks. Contact details go out only after a yes. Demo candidates are answered by a simulated Humpty a few seconds later.
- **Ingest** (`server/src/ingest`): board registry, polite per-host fetching (one request at a time per host, a gap between requests, back-off on 429/5xx), robots.txt checked when reading a careers page, ATS mappers, aggregator feeds, dedupe, liveness check, DNS/file company claims.
- **Voice** (`web/src/voice`): Silero VAD, Whisper (worker) or browser speech recognition, Kokoro (worker) or browser TTS, sentence-streamed with barge-in. Turn detection is a heuristic behind an `EndpointingPolicy` interface.
- **Pixel kit** (`web/src/pixel`): small palette, integer-scaled canvas scenes, sprites for both characters, bundled fonts (no CDN).
- **MCP** (`server/src/mcp`, `server/src/routes/mcp.ts`): 28 tools (16 for candidates, 15 for employers, 3 shared) that each call one of the app's own `/api/humpty/*` or `/api/dumpty/*` routes as the token's owner, so every validation and consent rule applies. Tokens are stored as sha-256 only. See [docs/MCP.md](docs/MCP.md).
- **Federation** (`server/src/federation*.ts`): signed JSON feeds of open roles and anonymised cards between instances an admin added, and signed intro messages. An intro still needs the candidate's yes on their own server. See [docs/FEDERATION.md](docs/FEDERATION.md).
- **Audit log** (`server/src/audit.ts`): an append-only, hash-chained record of automated decisions, with no names or contact details. See [docs/COMPLIANCE.md](docs/COMPLIANCE.md).
- **Candidate tools** (`server/src/routes/candidate-tools.ts`): posting liveness check, fit advice, CV and cover-letter drafts with a check that strips invented facts, PDF export. Draft or read-only; nothing is sent.
- **Security:** scrypt passwords, httpOnly SameSite cookie, JSON-only mutations (CSRF guard), login rate limiting, per-owner checks, webhook SSRF guard, signed deliveries, a 1 MiB request cap. Open findings: [docs/SECURITY-FINDINGS.md](docs/SECURITY-FINDINGS.md).

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Route index: [docs/API.md](docs/API.md).

## Deploy

Pick a host from the comparison in [docs/DEPLOY.md](docs/DEPLOY.md#2-where-to-host-it-honest-comparison). In short: persistent, always-on and free means Oracle Always Free (idle instances can be reclaimed) or hardware you own. Fly and Render need a few dollars a month for a disk. Render's free tier loses the database on every restart; [docs/FREE-HOSTING.md](docs/FREE-HOSTING.md) pairs it with a free off-host backup (the backup Worker was tested locally and not deployed). Codespaces is for demos.

| Host | Template | Disk for SQLite | Run for real? |
|---|---|---|---|
| Any machine with Docker, Raspberry Pi | `docker-compose.yml` | yes | compose file never run; the Dockerfile ran in CI |
| Oracle Cloud Always Free | `deploy/oracle/cloud-init.yaml` | yes | no |
| Fly.io | `fly.toml` | volume (paid) | no |
| Render | `render.yaml` | paid disk only | free plan deployed once on 2026-12-04, first build healthy; paid route not run |
| GitHub Codespaces | `.devcontainer/devcontainer.json` | with the codespace (dev/demo) | no |

No hosted LLM and no real email provider was tried. See the verified / not verified list in [docs/DEPLOY.md](docs/DEPLOY.md#11-what-is-verified-and-what-is-not) and the owner-only steps in [docs/GO-LIVE.md](docs/GO-LIVE.md).

For a public instance, set `HD_DEMO_DATA=off`, `HD_ADMIN_EMAIL`, `HD_PUBLIC_URL` and `HD_TRUST_PROXY=on` (behind your proxy), and configure mail.

## Tests

```bash
npm test          # server (node:test) + web (vitest)
npm run typecheck
```

The CI workflow (`.github/workflows/ci.yml`) runs typecheck, tests and the web build on every push to `main` and every pull request. `.github/workflows/security.yml` runs `npm audit` and gitleaks weekly and on pushes.

## Documentation

| Doc | What is in it |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | stack, layout, domain flows, settings model |
| [docs/API.md](docs/API.md) | route index |
| [docs/API-MATCHING.md](docs/API-MATCHING.md), [docs/API-PROFILE-EDIT.md](docs/API-PROFILE-EDIT.md), [docs/API-SETTINGS.md](docs/API-SETTINGS.md) | detail for matching, profile edits and settings |
| [docs/MCP.md](docs/MCP.md) | connect Claude Code, Claude Desktop or Cursor; tools; security |
| [docs/VOICE.md](docs/VOICE.md) | how a voice turn works; what is measured and what is not |
| [docs/FEDERATION.md](docs/FEDERATION.md) | the `humpty-federation/1` protocol between instances |
| [docs/EVAL.md](docs/EVAL.md) | every measured number and its limits |
| [docs/COMPLIANCE.md](docs/COMPLIANCE.md) | EU AI Act groundwork: audit log, human override, data export and erasure |
| [docs/DEPLOY.md](docs/DEPLOY.md) | hosts, TLS, mail, models, backups, every setting, verified and not verified |
| [docs/FREE-HOSTING.md](docs/FREE-HOSTING.md) | free hosting that keeps your data |
| [docs/GO-LIVE.md](docs/GO-LIVE.md) | the steps only the owner can do (accounts and secrets) |
| [docs/ROADMAP.md](docs/ROADMAP.md) | market check, position, phases |
| [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md), [docs/SECURITY-FINDINGS.md](docs/SECURITY-FINDINGS.md), [SECURITY.md](SECURITY.md) | what is protected, what was attacked, what is open, how to report |
| [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | how to help |

## Contributing

Small, tested, honest changes are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md): five commands to set up, how to add a skill, a job source, an ATS provider or an MCP tool, and the six rules every change must keep (consent first, no auto-apply, no phone-home, no invented facts, names never reach a score, say what was tested). Security problems go through [private reporting](https://github.com/vaibhav4046/humpty-dumpty/security/advisories/new), not a public issue.

## Where the idea came from

This is an independent project inspired by public descriptions of Jack & Jill. It is not affiliated with them. No proprietary code, prompts, models, data or assets of theirs were used, and nobody on this project has seen their source code. The design came from their public pages and documentation, press coverage, ordinary use of their candidate product as a signed-in user, and the open-source parts used here. The hiring side was designed from public information, not observed directly.

## Honest limits

- Demo jobs and candidates are **synthetic**. Real jobs come from public boards and feeds, which can change, block or rate-limit at any time.
- Employers only see candidates who signed up on **this** instance and switched discoverability on. A new instance has none.
- Turn detection is **heuristic**, not a trained model.
- Without an LLM the interviewer is rules-based: fine on structured answers, weak on nuance.
- Without Ollama or the optional in-process model, semantic scoring is TF-IDF.
- Salary benchmarks and pay estimates come from this app's own job list and are directional. An estimate needs at least 3 comparable postings and is always labelled.
- Visa detection is wording-based (regex over the posting). "Visa not mentioned" is the honest default. Always confirm with the employer. No company funding or growth data is shown.
- The first account on an instance is the admin unless `HD_ADMIN_EMAIL` is set.
- Voice needs a browser with microphone permission and, in production, HTTPS. Whisper and Kokoro download model weights on first use. It was never run with a real microphone, and the 1.5 s first-audio target is not met on the machine measured ([docs/VOICE.md](docs/VOICE.md)).
- Not load-tested. Single-process SQLite.
- SMTP and HTTP mail were tested against local fake servers only, not a real provider.
- Getting people to switch is a distribution problem code cannot solve: it needs a running instance, a model behind it, real employers posting roles and people who hear about it.

---

Independent project inspired by public descriptions of Jack & Jill; not affiliated with them. MIT licensed.
