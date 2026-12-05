# API route index

All routes are under `/api`. JSON in, JSON out. The session is the `hd_session` cookie. A `POST`, `PUT`, `PATCH` or `DELETE` that sends a body must use `content-type: application/json` (otherwise `415`). Errors look like `{ "error": "<sentence>" }`.

Route lists were read from `server/src/app.ts` and `server/src/routes/*.ts`. Field shapes for the busy areas are in:

- [API-MATCHING.md](API-MATCHING.md): fit rules, job search, consent card, shortlist, pipeline.
- [API-PROFILE-EDIT.md](API-PROFILE-EDIT.md): profile edit, "heard" changes, CV preview, mock feedback.
- [API-SETTINGS.md](API-SETTINGS.md): user settings, learning, operator settings, autopilot.

Access column: **public** = no sign-in, **user** = any signed-in account, **candidate** and **company** = that account type, **admin** = the operator account.

## Health and session

| Method and path | Access | What it does |
|---|---|---|
| `GET /health` | public | `ok`, `llm` status (mode, provider, model, `available`, `hosted`, `warning`), `embeddings`, `mail` and `emailConfigured`, `demoMode`, counts of jobs and candidates |
| `POST /auth/signup` | public | `{ email, name, password (8+), role: "candidate" \| "company" }`. Rate limited (20 an hour per IP). `403` when the admin closed sign-ups (the first account is always allowed). The answer depends on whether mail is configured, see "Sign-up answers" below |
| `POST /auth/login` | public | `{ email, password }`. 10 tries per 15 minutes per email. With mail configured, an address that signed up but has not opened its confirmation link gets the same `401` as a wrong password |
| `POST /auth/logout` | public | ends the session |
| `GET /me` | public | `{ user }`, `null` when signed out |

## Account

| Method and path | Access | What it does |
|---|---|---|
| `POST /auth/forgot`, `POST /auth/reset` | public | emailed one-time link (valid 1 hour); without mail the link is in the server log |
| `POST /auth/verify` | public | confirm email with the token (valid 24 hours) |
| `POST /auth/resend-verification` | public or user | signed out: `{ email }`, 3 an hour per address and 20 per IP, same answer whether or not the address exists or is already confirmed, `400` when the server has no mail. Signed in, with no body: resend to yourself |
| `POST /me/password` | user | change password; other devices are signed out |
| `GET /me/export` | user | everything held about the account as one JSON file |
| `DELETE /me` | user | hard delete; body `{ password }` |
| `GET /me/llm`, `PUT /me/llm`, `DELETE /me/llm`, `POST /me/llm/test` | user, session cookie only (`403` with any `Authorization` header) | your own model: `PUT { provider: "claude", model, apiKey? }` or `{ provider: "openai", baseUrl, model, apiKey? }`; the key is never sent back. 10 changes and 20 tests an hour. See docs/BYO-MODEL.md |

## Candidate: Humpty (`/humpty/*`, candidate)

| Method and path | What it does |
|---|---|
| `GET /humpty/history` | chat history, profile, discoverability |
| `POST /humpty/chat` | `{ text }`; streams the reply as SSE and ends with a `heard` event |
| `GET /humpty/profile` | `{ id, profile, networkOptIn, missing }`. `missing` lists what is still empty, from `role`, `years`, `skills`, `goals`, `where`, `salary`, `dealbreakers`, `openness` (same names as `PATCH`) |
| `PUT /humpty/profile` | older whole-field edit |
| `PATCH /humpty/profile` | set or clear any field, add or remove list items (see API-PROFILE-EDIT) |
| `POST /humpty/cv` | `{ text, apply, bullets? }`; preview or apply a pasted CV; the preview lists each role's achievement lines and only the ones sent back in `bullets` are kept. Section headings ("HIGHLIGHTS", "Experience:") are never read as a title or company. The text is never stored |
| `POST /humpty/network` | `{ optIn }`; switch discoverability by employers on or off (off for new accounts) |
| `GET /humpty/feed` | top matches and most recent, with unseen counts and the visa-hidden count |
| `GET /humpty/jobs` | search and filters: `q`, `location`, `remote`, `minSalary`, `currency`, `seniority`, `source`, `sort`, `limit`, `offset`, `includeHidden`; reports why roles were hidden |
| `GET /humpty/jobs/:id` | one role with its match and similar roles |
| `POST /humpty/jobs/:id/interest` | apply to a directly listed role; applying is the consent. Needs a confirmed email (when mail is on) and a profile at least 40% complete |
| `POST /humpty/jobs/:id/seen` | mark a role seen |
| `POST /humpty/jobs/:id/vote` | `{ vote: 1 \| -1 \| 0 }`. `0` undoes the vote and removes its learning signal; changing a vote replaces the earlier signal |
| `GET /humpty/companies` | company cards with your best score per company |
| `GET /humpty/home` | digest: new for you, top picks, recently tracked, top companies, pending intros |
| `GET /humpty/matches` | ranked matches (older list) |
| `GET /humpty/summary` | pending intro count and the latest one |
| `GET /humpty/tracker`, `PUT /humpty/tracker/:jobId`, `DELETE /humpty/tracker/:jobId` | tracker (saved, applied, interviewing, offer, rejected). `PUT` also takes `nextActionAt` (ISO date-time, `null` clears) and `followUpNote`; items carry `appliedAt`, `followUpDue`, `postingClosed` and, when due, a follow-up draft |
| `POST /humpty/jobs/:id/outreach-draft` | a note you can send the hiring team yourself, with the apply link and where to look for the right person. Nothing is sent or looked up. 30 an hour; `400` with no title or skills on your profile |
| `GET /humpty/drafts`, `DELETE /humpty/drafts/:id` | application drafts autopilot prepared; read and delete only, never sent |
| `GET /humpty/intros` | intros with the consent card |
| `POST /humpty/intros/:id/decide` | `{ accept }`. `409` once answered or withdrawn (including when the employer passed while it was waiting) |
| `POST /humpty/intros/:id/revoke` | withdraw after accepting; already-shared details cannot be recalled |
| `POST /humpty/mock/question`, `POST /humpty/mock/feedback` | mock interview |
| `GET /humpty/salary` | pay benchmark from this server's own jobs |
| `POST /humpty/digest` | send yourself a digest now |

## Employer: Dumpty (`/dumpty/*`, company)

| Method and path | What it does |
|---|---|
| `GET /dumpty/home` | summary per role: new candidates, intros waiting, open questions |
| `GET /dumpty/roles`, `POST /dumpty/roles` | list roles; create one `{ title, company, companyId? }` (new roles are blind) |
| `POST /dumpty/roles/from-text` | `{ text, title?, company? or companyId? }`: role and brief from a pasted job description; what it does not state is asked in the chat |
| `POST /dumpty/roles/from-job/:jobId` | role from a posting on the board of a company you claimed (`403` otherwise) |
| `GET /dumpty/roles/:id`, `PATCH /dumpty/roles/:id` | read; set `blind`, `listed`, `schedulingUrl`. Listing needs a confirmed email (when mail is on), a skill and 50% brief completeness |
| `POST /dumpty/chat` | `{ roleId, text }`; brief by conversation (SSE) |
| `GET /dumpty/roles/:id/history` | chat history |
| `PUT /dumpty/roles/:id/brief`, `GET /dumpty/roles/:id/brief/versions`, `POST /dumpty/roles/:id/brief/restore` | edit the brief; version list; restore `{ version }` |
| `GET /dumpty/roles/:id/questions`, `POST .../questions/:key/answer`, `POST .../questions/:key/skip` | open brief questions |
| `GET /dumpty/roles/:id/shortlist` | shortlist with a one-line take, unseen flags and a pay check |
| `GET /dumpty/roles/:id/candidates` | candidates best-first (API-MATCHING section 4) |
| `POST /dumpty/roles/:id/candidates/:cid/seen` | mark seen |
| `POST /dumpty/roles/:id/candidates/:cid/save`, `.../pass` | `{ note?, candidateNote? }`; teaches the ranking. A pass withdraws a still-pending intro request |
| `POST /dumpty/roles/:id/candidates/:cid/intro` | request an intro (needs a confirmed email when mail is on) |
| `GET /dumpty/roles/:id/pipeline`, `GET .../pipeline/board`, `PUT` or `POST .../pipeline/:cid` | pipeline; move a candidate `{ stage, note?, candidateNote? }`. `note` stays private; `candidateNote` is passed on when the candidate is told they were archived or hired. Archiving with a pending intro withdraws it |
| `GET /dumpty/roles/:id/funnel` | reached per stage, conversion, median days from intro to hire |
| `POST /dumpty/roles/:id/exclude` | `{ names }` exclusion list |
| `POST /dumpty/roles/:id/digest` | send yourself a digest for this role |
| `GET /dumpty/roles/:id/fairness` | name-shuffle check and the fields used and never used |
| `GET /dumpty/webhooks`, `POST /dumpty/webhooks`, `DELETE /dumpty/webhooks/:id` | HMAC-signed outbound webhooks |
| `GET /dumpty/webhooks/deliveries` | your last 50 deliveries with status, attempts and last error |

## Jobs supply and company claims (`/api`)

| Method and path | Access | What it does |
|---|---|---|
| `GET /public/jobs` | public | employer-sourced open roles only (ATS boards and direct listings), 20 a page, `?page=` and `?q=`; no personal data. 120 requests a minute per IP |
| `GET /public/jobs/:id` | public | `{ job }` (one `PublicJob`), `404` for anything a guest may not see |
| `GET /public/companies` | public | `{ companies: [{ name, openJobs, claimed }], total }`, most roles first, at most 500, `?q=` filters by name. Same guest-safe set as `/public/jobs` |
| `POST /dumpty/invites` | user | `{ company }`: a link to hand to someone at that company. 10 a day. Nothing is emailed. See "Employer invites" |
| `GET /public/invites/:token` | public | `{ company, boardIds }` or `404` (unknown, used or older than 14 days) |
| `GET /jobs/:id/liveness` | user | is the posting still up (`open`, `closed`, `unknown`); cached for hours |
| `POST /boards/detect` | user | `{ url }` careers page or domain; finds the ATS board and previews its open roles. 20 an hour |
| `POST /boards/adopt` | company | `{ provider, token, domain, invite? }`; registers and scans the board, creates the company row. 10 an hour |
| `POST /companies/:id/claim` | company | returns the proof line `humpty-verify=<secret>`, the DNS host, and the `/.well-known/humpty-verify.txt` URL |
| `POST /companies/:id/claim/verify` | company | checks DNS TXT first, then the file. 30 an hour |
| `GET /jobs` | user | plain keyword list of all stored jobs (first 100) |
| `POST /jobs/scan` | user | run a live scan now; 4 per 6 hours for the whole server; `400` when `HD_LIVE_JOBS` is not `on` |

## Settings and operator

| Method and path | Access | What it does |
|---|---|---|
| `GET /settings`, `PATCH /settings` | user | per-user settings |
| `GET /settings/learning`, `DELETE /settings/learning` | user | what the ranking learned about you; delete the signals |
| `GET /admin/settings`, `PATCH /admin/settings` | admin | operator settings and read-only status (LLM, mail, boards) |
| `GET /outbox` | user | the emails and notifications written for you |
| `POST /admin/reprobe` | admin | re-check the model server and return its status. 403 for non-admins |
| `POST /digest/run` | admin | run all digests for everyone now. 403 for non-admins |

## Sign-up answers

- **Mail not configured** (local installs): `200 { user }` with the session cookie, and `409` when the address already has an account. The `409` gives away that the address is taken. It stays because the alternative strands the person: a "check your inbox" answer is useless on a server that cannot send to any inbox.
- **Mail configured**: always `200 { ok: true, user: null, checkEmail: true, message }`, no cookie, for a new address and a taken one alike. A new address gets a confirmation link (`/verify?token=`); after `POST /auth/verify` the person logs in. Until then `POST /auth/login` answers `401` like a wrong password. An address that already has an account gets a "you already have an account" email with the log-in and reset links, and nothing about the account changes. An address that signed up but never confirmed is replaced by the newest sign-up (the old link stops working). At most 3 such emails an hour go to one address.
- Accounts created before this rule that never confirmed can still log in; they see the usual `403 confirm your email first` on actions that contact people.

## Employer invites

`POST /api/dumpty/invites` (any signed-in account) with `{ "company": "Acme" }` returns `{ link, company, boardIds, expiresAt }`. The company must already have open public roles here (`404` otherwise); the name is matched without regard to case and returned as the roles spell it. `link` is `<HD_PUBLIC_URL>/join?invite=<token>`. The server sends no email: the person who made the link decides who receives it. Only a hash of the token is stored.

`GET /api/public/invites/:token` returns `{ company, boardIds }`, where `boardIds` are `provider:token` ids to pre-select in the claim flow (empty when the company only has directly listed roles). Reading does not use the invite up. It is used up when a company account adopts one of those boards with `POST /api/boards/adopt { provider, token, domain, invite }`, and it expires after 14 days.

## Access tokens and MCP (`/api/tokens`, `/api/mcp`)

Setup, tool list and security notes: [MCP.md](MCP.md).

| Method and path | Access | What it does |
|---|---|---|
| `GET /tokens` | user (session cookie only) | `{ tokens: [{ id, role, name, hint, scope, createdAt, expiresAt, lastUsedAt }] }`. Never contains a token or its hash |
| `POST /tokens` | user (session cookie only) | `{ name (1-60), expiresInDays? (1-365), scope? ("write" default, or "read") }` returns `{ token: "hdp_...", id, name, hint, role, scope, createdAt, expiresAt, lastUsedAt, note }`. **The token is shown once**; only its sha-256 is stored. 20 creations an hour, at most 10 live tokens per user (`409`) |
| `DELETE /tokens/:id` | user (session cookie only) | revoke; takes effect on the next request. `404` for an unknown id or someone else's |
| `POST /mcp` | bearer token | MCP streamable HTTP (JSON-RPC 2.0), stateless: no session id, each POST is answered with JSON. Header `Authorization: Bearer hdp_...`. `401` for a missing, unknown, expired or revoked token (with `WWW-Authenticate: Bearer`), `429` after 120 calls a minute per token or 30 failed attempts a minute per IP. Candidate tokens get the Humpty tools, company tokens the Dumpty tools |
| `GET /mcp`, `DELETE /mcp` | n/a | `405` (`Allow: POST`): the server offers no server-initiated stream and has no session to close, which the MCP spec permits |

### Bearer tokens on the REST API

Scripts can call the REST routes with the same token instead of a session cookie: `Authorization: Bearer hdp_...`. The token acts as its owner with the owner's role, through the same validation, role and consent checks as the web app. A machine-readable description of the main routes is served at `GET /api/openapi.json` (source: [openapi.json](openapi.json)).

```sh
curl -H "Authorization: Bearer $HD_TOKEN" "$HD_URL/api/humpty/jobs?q=python&limit=5"
curl -X PUT -H "Authorization: Bearer $HD_TOKEN" -H 'content-type: application/json' -d '{"status":"saved"}' "$HD_URL/api/humpty/tracker/<jobId>"
```

- **Scopes.** A `write` token (the default, and every token made before scopes existed) may do what its owner can. A `read` token gets `403` on anything but `GET`; over MCP it only lists read-only tools.
- **Never with a token** (`403`, whatever the scope): `/api/tokens*`, `/api/me/llm*` (your own model key), `POST /api/me/password`, `/api/me/email*` (reserved), `DELETE /api/me`, `/api/admin/*` and `/api/digest/run`. Those need the signed-in web app. `GET /api/me` stays a cookie question and answers `{ user: null }` to a token.
- **CSRF.** A request with a bearer header and no cookie carries no ambient credential, so it is exempt from the cross-site check (a page on another site cannot set `Authorization` without a CORS preflight, which this server never answers). With a cookie as well, the usual CSRF rules apply. Bodies must still be JSON.
- **Limits.** 120 calls a minute per token, shared with `/api/mcp`; 30 failed token attempts a minute per IP. `401` (with `WWW-Authenticate: Bearer`) for an unknown, expired or revoked token. `last used` is updated at most once a minute.

## Sitemap and robots (not under `/api`)

- `GET /sitemap.xml`: `/`, `/jobs`, one `/jobs?q=<company>` per company with public roles and one `/jobs/<id>` per public role, all on `HD_PUBLIC_URL`. Only open, employer-sourced roles (never demo or aggregator rows). At most 5000 URLs.
- `GET /robots.txt`: allows everything except `/api/` (but allows `/api/public/`, which the public pages load) and points at the sitemap.

## Added in the latest pass

- `GET /dumpty/companies` (company user): the companies you claimed, started a claim on, or adopted a board for, plus a group for each company name on your roles. Each has `id` (what `POST /companies/:id/claim` takes; `null` for a group that is only a name on your roles), `name`, `domain`, `claimed`, `boards[]`, `roleCount`, `roles[]`, `jobCount`.
- `PUT /dumpty/roles/:id/brief` accepts `locations: string[]` (up to 10, 1 to 80 characters each).
- Pipeline items from `/dumpty/roles/:id/pipeline` and `/pipeline/board` carry `contact`: `{name, email, simulated, schedulingUrl}` once the intro is accepted, otherwise `null`.
- Board detect returns `roles: [{title, location}]` next to the older `titles`.
- Claim verify returns `reason` and `note` on failure; DNS lookups time out at 5 s each and the whole check at 10 s (`dns_timeout`, `timeout`).
- `/feed` items can carry `exploration: true`.
- `HiringBrief.remoteOk`: "Leeds or remote" is stored as hybrid with `remoteOk`.

## Candidate tools: open check, fit advice, tailored CV (`/api/humpty/tools/*`, candidate)

Everything here is a read or a draft. **Nothing is applied for, saved, emailed or submitted for you**, and no endpoint sends a message. All four are `POST` with a JSON body, need a signed-in candidate (`401` signed out, `403` for a company account) and answer `404` for an unknown `jobId`.

| Path | Body | Answer |
|---|---|---|
| `/tools/liveness` | `{ jobId }` or `{ url }` (exactly one, else `400`; `url` must be http(s)) | `{ state: "open"\|"closed"\|"unknown", confidence: "strong"\|"weak"\|"none", method: "ats-api"\|"ats-board"\|"http"\|"none", evidence: string[], url, jobId, checkedAt, cached, notice }` |
| `/tools/fit` | `{ jobId }` | `{ jobId, score: 1..5, matcherScore: 0..100, advice: "apply"\|"stretch"\|"skip", headline, reasons: { for[], against[] }, facts: { skills: {have[], missing[]}, seniority: {job, you, stepsAbove}, pay: {job, yourMin, shortfallPct, stated}, place: {jobLocation, jobMode, yourLocation, yourMode, fits}, dealbreaker, hidden }, notice }` |
| `/tools/tailor` | `{ jobId, cvText? }` (`cvText` up to 30000 characters) | `{ jobId, job, cv, coverLetter, matchedSkills[], notOnYourProfile[], usedCvText, injectionWarning, llm: {requested, used, removed[]}, checker: { removed[] }, draftOnly: true, notice }` |
| `/tools/pdf` | `{ jobId, document: "cv"\|"cover-letter", cvText? }` | `application/pdf` bytes, `content-disposition: attachment`, header `x-humpty-draft: true` |

**Liveness.** Only a known job or a public http(s) address is ever contacted: the SSRF guard runs before every request and every redirect hop, and a private or loopback address answers `unknown` without a request. Order of evidence: the provider's own endpoint or public board feed (Greenhouse, Lever, SmartRecruiters, Recruitee, Ashby: `strong`), then HTTP status, redirect and page wording (`weak`, after reading the site's `robots.txt`). A sign-in redirect, `401` or `403` is `unknown`; nothing behind a login is read and no cookie is sent. A `404`/`410` from a provider is `closed`; a timeout, `429` or `5xx` is `unknown`, never `closed`. Cached 6 hours (15 minutes for `unknown`). Limits: 30 checks per 10 minutes, and 10 `url` checks an hour (`429`).

**Fit.** The score is the existing matcher's (`matchJobs`, the same one behind `/matches`, with your votes and learned weights); `score` is that 0..100 mapped to 1..5 (82 / 68 / 52 / 40). `advice` is `skip` when a dealbreaker or the matcher's hard rules apply, `stretch` for a role two or more levels above you or with missing must-have skills, `apply` otherwise. Deterministic, no model needed. 60 a 10 minutes.

**Tailor and PDF.** The draft is built from your stored profile (title, employers, periods, skills, education, leadership evidence) and, if you paste it for this request, your CV text (used once, never stored). The job only changes the order and emphasis. A fabrication checker (`server/src/tailor.check.ts`) requires every number, name (employer, school, place), skill, job-title word and claim word ("led", "PhD", "award") in the output to be present in that source; if a configured model writes the letter, any sentence that fails is removed and listed in `llm.removed`. Job text is treated as data: instruction-shaped wording sets `injectionWarning` and is never obeyed. `notOnYourProfile` lists job skills you do not have; nothing about them is added. Pay, goals and dealbreakers are never used as claims. `400` if the profile has no experience or skills yet. `tailor` and `pdf` share 20 drafts an hour (`429`). The PDF is a plain text-only PDF 1.4 (Helvetica, A4); characters outside Latin-1 print as `?`.
