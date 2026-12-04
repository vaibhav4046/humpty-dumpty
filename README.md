# Humpty & Dumpty

An open-source, self-hostable two-sided AI hiring marketplace in pixel-art style.
**Humpty** is the candidate's agent. **Dumpty** is the hiring manager's agent. They match people and roles, and nobody is contacted until the candidate says yes.

It is a behavioural re-creation of what Jack & Jill publicly describes (candidate agent + hiring agent + consent-based intros), written from public pages only. It is independent and not affiliated with them. No proprietary code or assets were used. See [What was and was not reverse-engineered](#what-was-and-was-not-reverse-engineered).

## Run it

Needs Node 24+ (uses `node:sqlite` and native TypeScript stripping).

```powershell
npm install
npm run dev              # server :8787, web :5173 (open http://localhost:5173)
```

Production: `npm run build`, then `npm start` serves the API and the built web app on one port (`http://localhost:8787`).

No setup needed: the default `HD_LLM=auto` uses a local [Ollama](https://ollama.com) if one answers (default model `qwen3.5:4b`), else an OpenAI-compatible server if `HD_LLM_URL` or `HD_LLM_PRESET` is set, else the built-in rules-based brain (`HD_LLM=off` forces that).

| Env var | Default | Meaning |
|---|---|---|
| `PORT` | 8787 | server port |
| `HD_LLM` | `auto` | `auto`, `ollama`, `openai` or `off`; presets and privacy notes in [docs/DEPLOY.md](docs/DEPLOY.md) |
| `HD_LLM_URL` / `HD_LLM_MODEL` / `HD_LLM_KEY` | `http://localhost:11434` / `qwen3.5:4b` / none | model server |
| `HD_EMBED` / `HD_EMBED_MODEL` | `auto` / `all-minilm` | Ollama, else an in-process ONNX model if `@huggingface/transformers` is installed, else TF-IDF |
| `HD_LIVE_JOBS` | on | pull public Remotive / Arbeitnow job feeds at start and every `HD_JOBSCAN_HOURS` (24); set `off` to stay offline |
| `HD_HOST` | 127.0.0.1 | bind address; use `0.0.0.0` behind a reverse proxy or in a container |
| `HD_DATA_DIR` | `./data` | SQLite location |
| `HD_SMTP_URL` / `HD_MAIL_FROM` | empty | real email (`smtps://user:pass@host:465` or `smtp://...:587`); empty keeps emails in the in-app outbox |
| `HD_MAIL_HTTP_URL` / `HD_MAIL_HTTP_TOKEN` / `HD_MAIL_PROVIDER` | empty / empty / `generic` | email over HTTPS for hosts that block SMTP (`generic` JSON or `resend`) |
| `HD_PUBLIC_URL` | `http://localhost:8787` | base URL used in emailed links |
| `HD_TRUST_PROXY` | `off` | `on` only behind your own reverse proxy (client IP, secure cookies, HSTS) |
| `HD_BOARDS` | empty | public company boards to ingest, e.g. `greenhouse:gitlab,lever:spotify,ashby:ramp` |
| `HD_BACKUP_HOURS` | `0` | automatic SQLite backups to `data/backups` (0 = off; `npm run backup -w server` any time) |
| `HD_BACKUP_URL` / `HD_BACKUP_TOKEN` | empty | optional off-host copy (HTTPS PUT/GET); restored at boot if the database is missing |

## What you get

**Humpty (candidates):** voice/text interview that builds a profile live; a **Home** digest and an **Explore** feed (Top matches rail, day-grouped Most recent with unseen dots, Companies view, a deep-linkable role pane at `?review=<id>`, keyboard `j/k/t/p/Esc`); a one-line "Humpty's take" per role built from the real match reasons; a **visa-sponsorship filter** that hides roles whose text refuses sponsorship; pay shown as stated or as a clearly labelled estimate from similar postings; thumbs up/down that retrain ranking; job tracker board; mock interview with feedback; salary check from the local job corpus; intro inbox with yes/no; opt in or out of being found.

**Start from your CV (new):** paste CV text, preview exactly what Humpty read (title, company, years, skills, location), then add it to your profile. Contact details are stripped before parsing and the text is never stored. Pay, goals, dealbreakers and openness are never guessed from a CV; Humpty still asks. When no AI model is connected, the chat says so in one line instead of leaving scripted replies unexplained.

**Dumpty home and review (new):** a home summary (new candidates, intros waiting, open questions per role); open brief questions you can answer or skip inline (same skip list the chat uses); a pay reality check against comparable postings (shown only with 3+ peers in the same currency, directional); a split-pane shortlist with a one-line "take" built from the real criterion scores, unseen tracking, deep links (`?review=<candidateId>`) and keys `j`/`k`/`s`/`p`/`Esc`. Candidate visa need is shown as information only. It never changes score or rank, and the fairness report lists it under "never used". The hiring side was designed from the candidate-side observations and public information, not observed directly.

**Dumpty (hiring):** brief by conversation or pasted job description; editable criteria (must-have, weight) with version history and restore; shortlist with Excellent / Strong / Good / Partial fit and evidence per criterion; save / pass teaches the ranking; consent-based intro requests; pipeline board; blind mode; fairness check; exclusion list; email digest; HMAC-signed webhooks.

**Ready to host (new):** see [docs/DEPLOY.md](docs/DEPLOY.md).
- **Real email** through a dependency-free SMTP client (TLS, STARTTLS, auth) with a retrying outbox. Without SMTP every email stays in the in-app outbox.
- **Accounts:** password reset by emailed one-time link, email confirmation (required to list roles or contact people once SMTP is on), data export as JSON, hard account deletion.
- **Employers can list a role** on the candidate job board from Dumpty's settings. Candidates see only the summary and pitch (never criteria, signals or anti-signals) and can apply with Humpty. Applying is the consent, so the employer then receives the profile summary and contact.
- **Real jobs:** Remotive, Arbeitnow and Jobicy feeds plus company boards you name (Greenhouse, Lever, Ashby), loaded at start so a fresh install is not empty. Postings that leave a feed are removed.
- **Operations:** Dockerfile and compose file, online backups, GitHub Actions CI, trusted-proxy handling for rate limits.

**Shared:** an in-app outbox showing every email the agents write and whether it stayed local or was delivered.

## Deploy

Pick a host from the honest comparison table in [docs/DEPLOY.md](docs/DEPLOY.md#2-where-to-host-it-honest-comparison). In short: **persistent, always-on and free** means Oracle Always Free (idle instances can be reclaimed) or hardware you own; Fly and Render need a few dollars a month for a disk (Render's free tier loses the database on every restart); Codespaces is for demos.

| Host | Template | Disk for SQLite |
|---|---|---|
| Any machine with Docker, Raspberry Pi | `docker-compose.yml` | yes |
| Oracle Cloud Always Free | `deploy/oracle/cloud-init.yaml` | yes |
| Fly.io | `fly.toml` | volume (paid) |
| Render | `render.yaml` | paid disk only |
| GitHub Codespaces | `.devcontainer/devcontainer.json` | with the codespace (dev/demo) |

For hosts that lose their disk, set `HD_BACKUP_URL`: backups go off-host and the newest is restored at boot if the database is missing. That limits the damage, it is not a backup strategy.

**Untested:** the Dockerfile, compose file and all four templates were written without Docker or any cloud account and have never been run; no hosted LLM or real email provider was tried either. See the verified / not verified list in [docs/DEPLOY.md](docs/DEPLOY.md#11-what-is-verified-and-what-is-not).

## How it works

```
web (React 19, Vite)  ──/api──▶  server (Hono, node:sqlite)
  pixel kit (canvas)               auth · repo · matching · brain
  voice engine (browser)           LLM (Ollama / OpenAI-compatible, optional)
```

- **Brain** (`server/src/brain`): a deterministic interviewer (state machine over fields to learn) plus heuristic extraction. If an LLM is available it streams the reply and a second JSON call extracts facts; the JSON is validated by zod and merged. If the model is cold or slow it falls back to the offline reply after 12 s.
- **Matching** (`server/src/matching.ts`): jobs for a candidate are scored by skills 36%, semantic 20%, seniority 14%, location 10%, salary 10%, goals 10%, with dealbreaker and vote adjustments. Candidates for a role use weighted criteria, brief-skill coverage, seniority, location and pay. A failed must-have caps the fit at Partial. The matcher never reads names.
- **Consent** (`server/src/services.ts`): Dumpty requests, Humpty asks. Contact details go out only after a yes. Seeded demo candidates are answered by a simulated Humpty a few seconds later.
- **Voice** (`web/src/voice`): Silero VAD, Whisper (worker) or browser speech recognition, Kokoro (worker) or browser TTS, sentence-streamed so speech starts on the first sentence, with barge-in. Turn detection is a heuristic end-of-turn detector behind an `EndpointingPolicy` interface, so a trained model can be dropped in.
- **Pixel kit** (`web/src/pixel`): ≤ 32-colour palette, integer-scaled canvas scenes (meadow, office, night), sprites for both characters with states, a UI kit, bundled fonts (no CDN).
- **Security:** scrypt passwords, httpOnly SameSite cookie, JSON-only mutations (CSRF guard), login rate limiting, per-tenant ownership checks, webhook SSRF guard, signed deliveries.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tests

```powershell
npm test          # server (node:test) + web (vitest)
npm run typecheck
```

## What was and was not reverse-engineered

Inspected: the public marketing pages and docs, public JS chunks of the marketing site, a saved agent session that captured those pages, and, in a second pass, the logged-in candidate dashboard as seen by its own user in their own browser session (screens only: home, explore/inbox, tracker, role detail), plus a static scan of the app's public JavaScript chunks for library names and route shapes, following the method of [REA](https://github.com/morluto/rea) applied by hand (the REA package itself was not installed or run). From that we took product ideas only: the explore/home layout, deep-linkable role review, unseen tracking, honest "estimated salary" labelling, a right-to-work filter.
**Not** done: logging in on anyone's behalf, reading private API responses, calling their endpoints, copying their code, copy, assets or data. The bundle also exposes internal staff-tool routes; those were deliberately not explored or reproduced. Their backend, prompts, models and voice pipeline remain unseen; everything here is designed from described or observed behaviour, not copied. The library names seen in their bundle (auth, analytics, realtime, WebRTC voice, speech-to-text) informed what a production deployment would need, not this code, which uses open-source alternatives.

## Honest limits

- Seed jobs and candidates are **synthetic**. Live jobs come from public feeds by default (`HD_LIVE_JOBS=off` to disable). One real fetch on 2 Dec 2026 ingested 15 Remotive and 57 Arbeitnow postings; the feeds can change or rate-limit at any time.
- Turn detection is **heuristic**, not a trained model.
- Without an LLM the interviewer is rules-based: fine on structured answers, weak on nuance. With a 4B model, replies are fluent but occasionally odd.
- Embeddings come from Ollama (`ollama pull all-minilm`) or an optional in-process model; otherwise semantic scoring uses TF-IDF.
- Salary benchmarks and per-role pay estimates come from this app's own job corpus and are directional only; an estimate needs at least 3 comparable postings and is always labelled.
- Visa detection is wording-based (regex over the posting). "Visa not mentioned" is the honest default; always confirm with the employer. No company funding or growth data is shown because there is no source for it here.
- Voice needs a browser with microphone permission. Whisper and Kokoro download model weights on first use.
- Not load-tested; single-process SQLite.
- SMTP delivery is tested against a local fake server only, not a real provider. The Dockerfile, compose file and CI workflow were written without being run (no Docker here, not pushed). See the verified / not verified list in [docs/DEPLOY.md](docs/DEPLOY.md).
- Switching people over is a distribution problem code cannot solve: it needs a hosted instance, a model behind it, real employers posting roles and people who hear about it.

MIT licensed.
