# Humpty & Dumpty: architecture

An open-source re-creation of the *public behaviour* of a two-sided AI recruiting marketplace (candidate agent, hiring agent, consent-based intros), skinned as **Humpty & Dumpty in Pixel World**. It is independent and not affiliated with Jack & Jill. No proprietary code or assets are copied.

| Role | Here | What it does |
|---|---|---|
| Candidate agent | **Humpty** (the egg on the wall) | Voice or text career interview, editable profile, job matches, mock interview, salary check, tracker, intros |
| Hiring agent | **Dumpty** (the tall egg in the top hat) | Hiring brief, candidate search, shortlist, pipeline, intros |

## Stack

- **Server**: Node 24, Hono, `node:sqlite`, zod. No build step (native TypeScript stripping). Started with `--experimental-sqlite`.
- **Web**: Vite, React 19, TypeScript, React Router 7. Canvas pixel scenes and a pixel UI kit.
- **LLM** (optional): Ollama native API, or any OpenAI-compatible endpoint (`HD_LLM=auto|ollama|openai|off`, presets for Groq, OpenRouter, Gemini, Cerebras). A deterministic rules-based brain runs when no model is reachable. Hosted endpoints get a redaction pass first. See `docs/DEPLOY.md` section 5.
- **Embeddings** (optional): Ollama `all-minilm`, else an in-process ONNX MiniLM if `@huggingface/transformers` is installed, else TF-IDF cosine (`HD_EMBED`).
- **Voice** (in the browser): Silero VAD (`@ricky0123/vad-web`), Whisper (`@huggingface/transformers`) or Web Speech for STT, Kokoro (`kokoro-js`) or `speechSynthesis` for TTS, a heuristic turn detector and barge-in.
- **Mail**: dependency-free SMTP client (TLS, STARTTLS, auth) or an HTTPS mail endpoint, with a retrying outbox. No mail setting means emails stay in the in-app outbox.
- **Storage**: one SQLite file, `humpty.db`, in `HD_DATA_DIR`. Online backups with `VACUUM INTO`, optional off-host copy.

## Layout

```
shared/types.ts          contract used by server and web
server/src/app.ts        routes are mounted here
server/src/routes/       account, candidate, humpty, explore, dumpty, hiring, supply, settings
server/src/brain/        interviewer state machine, profile edit, brief and criteria parsing, "heard" diffs
server/src/ingest/       board registry, ATS readers, aggregator feeds, detection, liveness, scan loop
server/src/matching.ts   scoring for jobs (candidate side) and candidates (employer side)
server/src/services.ts   intros, consent, webhooks, digests
server/src/consent.ts    consent cards, revoke after yes, pipeline board
server/src/claims.ts     company domain claims
server/src/learn.ts      per-user learning from signals
server/src/autopilot.ts  opt-in background re-match and notify
server/src/settings.ts   per-user and operator settings
server/src/backup.ts     snapshots, off-host upload, restore on boot
server/seed/             boards.seed.json (173 boards)
web/src/pages/           humpty/ (candidate), dumpty/ (employer), landing/, account pages
web/src/voice/           VoiceEngine and turn detector
web/src/pixel/           sprites, PixelWorld canvas, UI kit
scripts/                 dev runner, board discovery
```

Route index: [API.md](API.md). Detail for specific areas: [API-MATCHING.md](API-MATCHING.md), [API-PROFILE-EDIT.md](API-PROFILE-EDIT.md), [API-SETTINGS.md](API-SETTINGS.md).

## Voice module contract (`web/src/voice/index.ts`)

```ts
export type VoiceState = 'idle'|'loading'|'listening'|'user_speaking'|'thinking'|'agent_speaking';
export interface VoiceOptions { stt: 'whisper'|'browser'; tts: 'browser'|'kokoro'; lang?: string }
export interface VoiceEvents {
  onState(s: VoiceState): void;
  onInterim?(text: string): void;       // best-effort live text
  onTranscript(text: string): void;     // final text of one completed user turn
  onMicLevel?(v: number): void;         // 0..1
  onSpeakLevel?(v: number): void;       // 0..1 (drives sprite mouth)
  onProgress?(label: string, pct: number): void; // model downloads
  onError(e: Error): void;
}
export class VoiceEngine {
  constructor(opts: VoiceOptions, events: VoiceEvents);
  start(): Promise<void>;               // mic + VAD + load models
  stop(): void;
  speak(text: string | AsyncIterable<string>): Promise<void>; // sentence-chunked, cancellable
  interrupt(): void;                    // stop TTS now (barge-in calls this)
  setThinking(on: boolean): void;
}
export class TurnDetector { /* pure, unit-tested end-of-turn logic */ }
```

## Pixel module contract (`web/src/pixel/index.ts`)

```tsx
<PixelWorld scene="meadow|office|night" />          // fixed full-bleed canvas background, 320x180 logical scaled up, pixelated
<Sprite who="humpty|dumpty" state="idle|listening|thinking|talking|happy|sleepy" mouth={0..1} scale={n} />
// UI kit: PixelButton, PixelPanel, PixelTag, PixelMeter, PixelInput, PixelTextarea, PixelDialog, PixelAvatar, PixelTabs, PixelToast
// tokens: web/src/styles/pixel.css (CSS vars, fonts bundled locally, no CDN)
```

## Domain flows

1. **Candidate interview.** `POST /api/humpty/chat` (SSE) extracts facts into the profile turn by turn. Each reply ends with a `heard` event listing the changes, and each change has an undo in the UI (it is a `PATCH /api/humpty/profile` that restores the old value). A CV can be pasted, previewed and applied (`POST /api/humpty/cv`); the text is parsed and dropped. Candidates are invisible to employers until they opt in (`POST /api/humpty/network`).
2. **Candidate matching.** `GET /api/humpty/feed`, `/jobs` (search and filters), `/jobs/:id`, `/home`, `/companies`, `/matches`. Scores come from `matching.ts`: skills 34%, semantic 18%, level 18%, place 10%, pay 10%, goals 10%. Then come dealbreaker, vote and bounded learned adjustments (at most 6 points). Hard rules run last: a dealbreaker word, a role two or more levels below you, or an unrelated field hides the role and caps the score at 30. A role two or more levels above is capped at 44. Roles that state a refusal to sponsor are hidden for people who need sponsorship.
3. **Supply.** The scanner fills `jobs` from the board registry (seed file, `HD_BOARDS`, `HD_BOARDS_URL`, boards employers adopt) and from the Remotive, Arbeitnow and Jobicy feeds. It dedupes across sources (the employer's own ATS wins), closes postings that disappear, and records board health. Only employer-sourced roles appear on the guest-visible `GET /api/public/jobs`.
4. **Employer onboarding.** Either create a role and chat (`POST /api/dumpty/roles`, `POST /api/dumpty/chat`), or bring real jobs: `POST /api/boards/detect` (find the ATS board behind a careers URL or domain), `POST /api/boards/adopt` (register and scan it), then `POST /api/companies/:id/claim` and `/claim/verify`. The claim proof is `humpty-verify=<secret>` as a DNS TXT record on the domain, or a file at `/.well-known/humpty-verify.txt`. DNS is checked first.
5. **Dumpty brief.** `HiringBrief` is versioned and restorable. Criteria are atomic and flagged must-have, nice-to-have or neutral. Open questions can be answered or skipped inline (`/api/dumpty/roles/:id/questions`).
6. **Shortlist and consent.** `GET /api/dumpty/roles/:id/candidates` returns candidates best-first with a fit label (Excellent, Strong, Good, Partial), must-haves met, reasons, gaps and criteria scores. Only discoverable candidates who are not "not looking" appear. New roles are blind: names and employers are hidden until the candidate accepts an intro for that role. Save and pass teach the ranking. An intro request goes to the candidate's Humpty as a pitch (never the brief). The candidate sees a consent card with `willShare` (name, email, skills summary) and `willNotShare` (salary expectations, dealbreakers, goals, other roles tracked, CV text), then accepts or declines. After accepting, they can withdraw. Details already sent cannot be recalled.
7. **Pipeline.** Stages: saved, intro requested, intro made, archived, hired, withdrawn. Intro stages change only through the consent flow.
8. **Autopilot (opt-in, default off).** Every `HD_AUTOPILOT_HOURS` the server re-matches profiles of users who opted in and writes one grouped notification for new matches at or above their minimum fit. It respects quiet hours and the digest gap. It never applies, requests intros or messages employers.
9. **Daily digests.** Every `HD_DIGEST_HOURS`, candidates and roles with a complete enough profile or brief get a digest in the outbox (or by email when mail is configured). A candidate's digest setting `off` skips it. The per-user digest *frequency* and the employer notification settings are saved but not applied to role digests.
10. **Integrations.** Outbound HMAC-signed webhooks (headers `x-hd-event`, `x-hd-signature: sha256=...`) for `intro.requested`, `intro.accepted`, `intro.declined`, `intro.withdrawn` and `candidate.hired`, plus an optional Slack incoming webhook (`HD_SLACK_WEBHOOK`). Targets must resolve to public addresses. There is no inbound ATS write endpoint: ATS data flows in only by reading public job boards.
11. **Fairness.** Blind mode hides names. Matching never uses name, age or gender. `GET /api/dumpty/roles/:id/fairness` re-scores with shuffled names and reports the largest difference, and lists the fields used and the fields never used. Candidate visa need is shown to employers as information only and never scored.
12. **Accounts and data.** scrypt passwords, httpOnly session cookie, password reset and email confirmation by one-time link (links go to the server log when no mail is configured), `GET /api/me/export` (JSON), `DELETE /api/me` (hard delete, needs the password).

## Settings model

- **Per user** (`/api/settings`): autopilot, notification digest, minimum fit, channel, quiet hours, feed options, learning, `hiring.blindFirst`. Stored as one validated JSON blob. Not every key is applied yet; the table in `API-SETTINGS.md` says which.
- **Operator** (`/api/admin/settings`, admin only): enabled sources, scan cadence, demo mode, sign-ups open. These override the environment at boot. Demo mode applies at once; the rest apply after a restart. The environment variables themselves are listed in `docs/DEPLOY.md` section 9.
- **Admin** is the verified account whose email is `HD_ADMIN_EMAIL`, or the first account ever registered when it is unset.
