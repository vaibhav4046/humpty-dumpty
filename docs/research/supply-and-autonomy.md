# Supply and autonomy: how a fresh install becomes a living marketplace

Research date: 2026-12-04. Scope: public information only. No Jack & Jill system was touched. No account was created anywhere. Every external fact below was read from the cited page during this session unless marked otherwise.

Evidence marks used throughout:

- **[V]** read on the vendor's or primary publisher's own page this session.
- **[T]** only seen on third-party pages (blogs, scraper vendors, forums). Treat as a lead, not a fact.
- **[U]** unverified: from memory, inferred, or a fetch failed. Must be checked before anyone relies on it.
- Effort: **S** = under half a day, **M** = 1 to 2 days, **L** = 3 days or more (estimates, not measurements).

---

## 0. The short version

1. **Supply is the lever, and the biggest multiplier is a registry of employer ATS boards** (provider + token) that ships pre-filled and grows by itself. The three ATS providers already in `ingest.ts` have vendor-documented public GET endpoints [V]. Four more (SmartRecruiters, Recruitee, Teamtailor RSS, Personio XML) are documented or live-verified [V] and cost one mapper each. Today a fresh install has only three aggregator feeds because `HD_BOARDS` defaults to empty.
2. **The three aggregator feeds the app ships with have terms the app currently does not meet** (details in section 1.2). Remotive asks for at most 4 requests a day and forbids showing its listings in order to collect sign-ups [V]; Humpty's job list sits behind sign-up. Jobicy's legacy endpoint the code calls is officially deprecated [V]. These are cheap to fix and should be fixed first.
3. **Federation is worth building only in a narrow form: federate pointers, not payloads.** Share a signed directory of ATS board tokens (public facts; every receiver fetches jobs from the employer's own API and so cannot be fed fake jobs). Defer cross-instance native listings until some instance has native employers. Do not build ActivityPub.
4. **A zero-cost brain exists and the code is closer to it than it looks**, but two code details block most free endpoints (the URL path is hard-wired to `/v1/chat/completions`, and the probe calls `/v1/models`). Free hosted endpoints are poor defaults for a public instance (privacy terms, region bans). The best default order is: local Ollama if present, then in-browser WebGPU model per user, then bring-your-own-key, then the existing rules brain.
5. **Truly zero-cost always-on hosting with persistent SQLite does not exist among the options checked.** Oracle Always Free is the only near-free persistent option and it needs a credit card and manual setup. Everything else is either ephemeral on the free tier or $5-ish a month. Be honest about that in the README.

---

## 1. Baseline: what the repo does today

Read: `README.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOY.md`, `server/src/ingest.ts`, `server/src/llm.ts`, `server/src/config.ts`, `server/src/db.ts`, `server/src/index.ts`, `server/src/app.ts`, `server/src/repo.ts` (jobs and listings), `server/src/brain/agents.ts`, `server/src/embed.ts`, `server/src/matching.ts` (weights and `buildPreference`), `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`.

### 1.1 Facts about the current code

| Area | What exists |
|---|---|
| Job sources | `FEEDS`: Remotive, Arbeitnow (first 60), Jobicy. Boards via `HD_BOARDS` (Greenhouse, Lever, Ashby), default empty. Scan at boot and every `HD_JOBSCAN_HOURS` (24). |
| Per-board caps | Each of Greenhouse, Lever and Ashby is `.slice(0, 100)`: larger employers are truncated silently. |
| Filter | `toJob` returns `null` when `extractSkills` finds nothing, so non-technical roles are dropped at ingest. |
| Refresh | `upsertJob` inserts only when the id is new, so edits, pay changes and updated descriptions never flow in. `prune` removes postings that left a source (never on an empty fetch). |
| Employer roles | `repo.listingFor` / `syncRoleListing` publish an employer's role as a `source: 'company'` job with `url: ''`. |
| LLM | `llm.ts`: provider `ollama` (native `/api/chat`) or `openai` (`${HD_LLM_URL}/v1/chat/completions`, probe `${HD_LLM_URL}/v1/models`). Two call shapes only: `streamChat` for the spoken reply (160 tokens) and `completeJson` for fact extraction. Used from `brain/agents.ts` and `mock.ts`. Falls back to the rules brain after a 12 s first-token timeout. |
| Embeddings | `embed.ts` supports only Ollama `/api/embed`; otherwise TF-IDF. |
| Feedback | `job_votes` gives +/-5 points per voted job. `buildPreference` learns a skill/seniority adjustment bounded to +/-6 points from employer save/pass. |
| Seed data | `seedDatabase` inserts fictional jobs and candidates (`source: 'seed'`, `network_opt_in = 1`). |
| Public surface | None without login except `/api/health`. `web/index.html` has Open Graph tags only. No sitemap, robots, or server-rendered pages. |

### 1.2 Defects and compliance risks found while reading (none fixed: this task edits one file only)

| # | Finding | Evidence | Severity |
|---|---|---|---|
| D1 | Remotive's own docs: advise max 4 requests per day, block above 2 per minute, jobs delayed 24 h, must link back and name Remotive, must not send jobs to third parties, and "showing listings to collect signups" breaches their terms [V]. Humpty requires an account to browse jobs, and `POST /api/jobs/scan` allows 4 scans per 6 h (up to 16 a day) which each hit Remotive. | `ingest.ts` FEEDS; `app.ts` `/api/jobs`, `/api/jobs/scan` | High |
| D2 | Jobicy: the code calls `https://jobicy.com/api/v2/remote-jobs?count=50`. A live GET today returned 200 with a `migrationNotice` saying it is a legacy endpoint and to move to `https://jobicy.com/api/jobs` [V]. Jobicy terms: credit Jobicy, keep apply links on Jobicy's page for the free API, mark closed jobs as unavailable, new listings are delayed three hours, feed covers the last 7 days [V]. | `ingest.ts` FEEDS | Medium |
| D3 | `docs/DEPLOY.md` section 4 tells operators to set `HD_LLM_URL=https://your-provider.example/v1`. `llm.ts` appends `/v1/chat/completions` itself, producing `/v1/v1/chat/completions`. | `llm.ts` lines 45, 106 | Medium (docs bug) |
| D4 | Render's free web service blocks outbound ports 25, 465 and 587 [V], so the SMTP-only mailer (`mailer.ts`) cannot send on that tier. | `mailer.ts`, Render free docs | Medium for that host |
| D5 | Seed candidates are `network_opt_in = 1`; `candidatesFor` style queries use `WHERE network_opt_in = 1`. A real employer on a public instance can therefore be shown fictional people. The UI carries a `seed` source tag but I did not audit every screen. | `repo.ts` line 38, `seed.ts` | Medium [U: UI labelling not fully audited] |
| D6 | `upsertJob` never updates; per-board cap of 100 is silent; non-tech jobs dropped (see 1.1). | `ingest.ts`, `repo.ts` | Low to medium |

---

## A. Real job supply at scale

### A.1 Sources, with terms

All "auth" entries refer to what the public read endpoint needs.

**Employer-run ATS public job boards (the primary supply: employer-published, apply-link points at the employer)**

| Provider | URL pattern | Auth | Limits and terms found | Status in repo | Evidence |
|---|---|---|---|---|---|
| Greenhouse | `GET https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`; also `/boards/{token}` (org name), `/departments`, `/offices`; single job `?pay_transparency=true` adds pay ranges | None for GET (Basic auth only for application POST) | "Requests may be rate limited"; no numbers; no formal terms or caching guidance on the page | Yes | [V] docs.greenhouse.io/job-board.html |
| Lever | `GET https://api.lever.co/v0/postings/{site}?mode=json` (EU: `api.eu.lever.co`); `skip`, `limit`, `location`, `team` filters | None shown for GET | Only published postings visible; "may be scraped by third parties"; GET rate limit not stated; POST applications capped at 2/s | Yes, EU host missing | [V] github.com/lever/postings-api |
| Ashby | `GET https://api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true` | None shown | No rate limit or terms on the page. Board name is the path in `jobs.ashbyhq.com/{name}`; case matters [T] | Yes | [V] developers.ashbyhq.com public-job-posting-api |
| SmartRecruiters | `GET https://api.smartrecruiters.com/v1/companies/{id}/postings` (`limit` up to 100, `offset`, `totalFound`) | A live GET for company `smartrecruiters` returned JSON, items `visibility: PUBLIC`, no key sent. Official Posting API page says API key or OAuth are supported. | Terms and limits not read | No | [V] live response; docs page [V] partial |
| Recruitee | `GET https://{company}.recruitee.com/api/offers/` | None (OpenAPI says `security: []`) | No limits or terms on the page | No | [V] docs.recruitee.com |
| Personio | `GET https://{company}.jobs.personio.de/xml` (some accounts `.com`) | None; employer must activate the feed [T] | XML, fields: name, office, department, jobDescriptions, employmentType, seniority, schedule, yearsOfExperience; no limits stated | No | [V] developer.personio.de |
| Teamtailor | `GET https://{company}.teamtailor.com/jobs.rss` with `per_page`, `offset` (100 by default) | None; Teamtailor says "all of the data is publicly available" | No restrictions stated. A `/jobs.json` variant exists but is undocumented [T] | No | [V] support.teamtailor.com RSS guide |
| Workable | Official API needs a bearer token [V]. A keyless widget `https://apply.workable.com/api/v1/widget/accounts/{slug}` is widely used [T] and `https://www.workable.com/api/accounts/{subdomain}` is listed as vendor-documented by one aggregator [T]; I could not confirm either on Workable's own page | Widget: none [T] | Unofficial: may change | No | [V] official needs auth; [T] widget |
| BambooHR | `GET https://{company}.bamboohr.com/careers/list` (list only; detail at `/careers/{id}/detail`) | None | Undocumented, can change; some tenants disable it | No | [T] |
| Breezy HR | `GET https://{company}.breezy.hr/json` | None | Undocumented | No | [T] |
| Others (Gem, Pinpoint, Polymer, Rippling, Workday) | Per one aggregator: Gem `api.gem.com/job_board/v0/{board}/job_posts/`, Pinpoint `/postings.json`, Workday POST with `limit` max 20 and "not supported for third parties" | None | Workday and Rippling undocumented; skip Workday | No | [T] cavuno.com ATS roundup |
| JazzHR, Comeet | Need the employer's own key | Key | Not usable without the employer | No | [T] |

Reading across the table: the six vendor-documented keyless boards (Greenhouse, Lever, Ashby, Recruitee, Teamtailor RSS, Personio XML) are the legitimate core. None states a rate limit, so the app must self-limit (section A.3).

**Open and aggregator job APIs**

| Source | Endpoint | Auth | Limits and terms | Redistribution | Evidence |
|---|---|---|---|---|---|
| Remotive | `GET https://remotive.com/api/remote-jobs` | None | Max 4 per day advised; over 2 per minute blocked; 24 h delay; must link to the Remotive URL and name Remotive; do not feed Google Jobs/LinkedIn/aggregators; no sign-up-gating | No | [V] github.com/remotive-com/remote-jobs-api |
| Arbeitnow | `GET https://www.arbeitnow.com/api/job-board-api` (UK: `arbeitnow.co.uk`); `?visa_sponsorship=true` | None, "no API key" | No rate limit or attribution stated; author asks commercial users to contact him | Unstated: do not export | [V] arbeitnow.com/blog/job-board-api |
| Jobicy | `GET https://jobicy.com/api/jobs` (30 req/s/IP, hourly sync recommended, random minute 01-59) | None | Credit Jobicy; keep apply links at Jobicy; mark closed jobs; may store, cache, redistribute and run AI over it; no spam networks or misleading databases | Yes with attribution | [V] jobicy.com/jobs-rss-feed |
| Himalayas | `GET https://himalayas.app/jobs/api` (and `/search`) | None shared allowance; free key gives 60/min and 10,000/day | Visible source credit; Apply must use their `applicationLink`; do not pass on to other job boards, aggregators, Google Jobs or LinkedIn | No | [V] himalayas.app/docs/remote-jobs-api |
| Hacker News (monthly "Who is hiring?") | Official `https://hacker-news.firebaseio.com/v0/item/{id}.json` (read `kids`, ranked order); Algolia search `search_by_date` with `tags=story,author_whoishiring` [U: tag pattern from docs example, untested] | None | Firebase API: "no rate limit" stated; repo MIT [V]. Algolia limits not stated anywhere I could read [U]. HN terms of use page not read [U]. | Link back; store short excerpts only | [V] github.com/HackerNews/API; [T] Algolia usage |
| USAJOBS (US federal) | Search API, key and `User-Agent` email required [T for exact headers] | Free registration, done by the operator | Public data may be copied, stored and redistributed commercially without OPM approval; attribution encouraged; may not imply government endorsement; no circumventing rate limits | Yes | [V] developer.usajobs.gov/guides/terms-of-service |
| Bundesagentur fuer Arbeit Jobsuche (Germany) | `https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs`, header `X-API-Key: jobboerse-jobsuche` | Public client id | Community-documented (bundesAPI), no licence or limits stated | Unstated | [T] github.com/bundesAPI/jobsuche-api |
| Adzuna | Keyed API | Free key | Free tier is "for evaluating"; publishing allowed with attribution; other commercial use needs agreement; free-tier numbers only from third parties (about 1,000 calls a month) | Needs agreement | [V] terms (partial), [T] limits |
| We Work Remotely, RemoteOK | API terms page returned 403 and the RemoteOK repo URL 404 | n/a | Not read | Unknown | [U] do not ingest until terms are read |

**Structured data on employers' own pages**

- Schema.org `JobPosting` JSON-LD is the standard way employers expose jobs to Google. Required: title, description, datePosted, hiringOrganization, jobLocation (or `applicantLocationRequirements` for remote); recommended: validThrough, baseSalary, directApply. Pages must show job details without login. **Job postings "made on behalf of an organization or company without authorization" violate Google's policy** [V] developers.google.com job-posting guidelines. Implication: the app may *read* JSON-LD from a domain, but must never *emit* `JobPosting` markup for ATS-ingested jobs. It may emit it only for roles the employer listed themselves.
- Web Data Commons publishes `JobPosting` class subsets extracted from Common Crawl, annually; the 2024 corpus covered 2.4 billion pages from 37.4 million sites [T] bwl.uni-mannheim.de. It is historical, so useful for finding domains that publish JobPosting, not for live jobs.
- Common Crawl: terms say content may carry third-party terms and users indemnify Common Crawl [V] commoncrawl.org/terms-of-use. Collection index lists the latest crawl as `CC-MAIN-2026-47` [V]. A single CDX query for `jobs.lever.co/*` returned HTTP 504 [H]: whether it works at useful volume is **[U]**.
- Sitemaps: no source found documenting a general approach; per-domain `sitemap.xml` plus JSON-LD is a standard technique [U].

### A.2 Discovering which company uses which ATS, automatically

The goal: a `boards` registry (provider, token, company, domain, status) that fills itself. Ranked from cheapest and safest to costliest:

1. **Parse tokens out of URLs already in hand.** Any URL matching `boards.greenhouse.io/{t}`, `job-boards.greenhouse.io/{t}`, `jobs.lever.co/{t}`, `jobs.ashbyhq.com/{t}`, `apply.workable.com/{t}`, `{t}.recruitee.com`, `{t}.teamtailor.com`, `{t}.jobs.personio.de`, `careers.smartrecruiters.com/{t}` yields a board with zero guessing. The URL shapes are from vendor docs for Greenhouse/Lever/Ashby [V] and from third parties for the rest [T]. Inputs: every `url` already stored in `jobs`, text of HN "Who is hiring" comments, the employer's pasted careers URL (flow B), and peers' directories (flow E).
2. **Hacker News "Who is hiring?" threads.** The posts name the company and often include the careers or ATS URL. The thread's comments are the jobs, so the same fetch yields both supply and tokens. `item.kids` is documented [V]. Posts are third-party free text: store company, role line, location, link back to the HN comment and a short excerpt only; do not mirror the full text.
3. **Employer self-submission** ("paste your careers URL or domain", section B): instant detection, instant preview.
4. **Careers-page fetch for a seed domain list**: fetch `https://{domain}/robots.txt`, obey it, fetch the homepage and any `/careers` or `/jobs` link, look for ATS hosts in `href`, `iframe` and `script` attributes. Legitimate and cheap per domain, but it needs a domain list, and the sources for that need care:
   - Wikidata is CC0 and has a public SPARQL endpoint with a 60 s timeout, 5 parallel queries per IP and a mandatory descriptive `User-Agent` [V]. Companies with an official-website property are a clean, redistributable seed [U: exact property and query not tested].
   - The Tranco top-1M list is a mix whose component licences include CC BY-NC [V], and Tranco itself states no licence [V]: do not bundle it. Operators may fetch it themselves for local discovery only.
   - Employers' domains from official sponsor registers (below).
5. **Visa-sponsor registers as a seed with a built-in differentiator.** The UK Home Office publishes a CSV "Register of Worker and Temporary Worker licensed sponsors", updated on most working days (latest 4 Dec 2026) and listing the worker routes and sponsor rating [V] gov.uk. The page states no licence; GOV.UK's default is usually the Open Government Licence but that is **[U]** here. Column list not seen **[U]**; it lists organisation names, not domains, so mapping name to board needs a probe (item 6). The US Department of Labor publishes quarterly cumulative LCA (H-1B, H-1B1, E-3) and PERM disclosure files as .xlsx back to FY2008, with no terms of use stated [V] dol.gov. Both feed a "verified sponsor" badge for the visa filter that already exists in `feed.ts`.
6. **Probing token guesses** (slugify the company name, `GET /v1/boards/{slug}` on each provider, accept only if the returned organisation name fuzzy-matches the register name). It is the only route that works from names alone, but it generates many misses against third-party APIs that publish no limits. If used: global 1 request per second per host, jitter, stop on 429 using `Retry-After`, cap per run, run only on operator request. Do not make it a default background job.
7. **Common Crawl index prefix queries** for the ATS hosts, **[U]** (one query timed out; revisit with the columnar index or WDC dumps if volume is needed).

**Rate and politeness rules the scanner should enforce (design, not vendor-mandated):** descriptive `User-Agent` with a contact URL (the current agent string has none), one in-flight request per host, at most about 1 request per second per host with jitter, exponential back-off on 429 and 5xx using `Retry-After`, a board marked `dead` after three consecutive 404s, a re-check of dead boards monthly, `ETag`/`If-None-Match` where the server sends it **[U: not observed]**.

### A.3 What `ingest.ts` covers and what to add first

Covers: three aggregators and Greenhouse, Lever, Ashby boards from an env list. Gaps in priority order:

1. **Fix D1, D2** (Remotive schedule, guest-browsable job list; Jobicy new endpoint and attribution). Effort S.
2. **Board registry + default seed file + loader.** New table `boards(id, provider, token, company, domain, status, job_count, last_ok_at, last_checked_at, fail_count, origin)` where `origin` is `seed|discovered|owner|peer`. `scanLiveJobs` iterates the registry plus `HD_BOARDS`. On first boot, scan the first batch (for example 50 boards) before reporting ready, then continue in the background. At 1 request per second, 50 boards is about a minute and 500 boards about nine minutes (estimate). Effort M.
3. **More mappers:** SmartRecruiters, Recruitee, Teamtailor RSS, Personio XML (needs a minimal XML/RSS reader; Node has none built in, so either a small function for these two fixed schemas or one dependency such as `fast-xml-parser` **[U: not evaluated]**), Workable widget (mark experimental [T]). Each pure mapper gets a fixture in `server/src/fixtures/` and a test, like the existing four. Effort M for the batch.
4. **Refresh and expiry:** `ON CONFLICT DO UPDATE` in `upsertJob`; `last_seen_at`; honour Jobicy "mark closed" rules; raise the 100 cap or paginate (Lever `skip/limit` [V]); decide whether to keep jobs with no recognised skills (tag a `category` instead of dropping). Effort S.
5. **Hacker News monthly thread ingester** (read `kids`, parse the "Company | Role | Location | Remote | Visa" first line with a regex first and the LLM only if available, harvest ATS URLs into the registry). Effort M.
6. **JSON-LD reader for claimed or seed domains** (robots-aware, `JobPosting` only, single-job pages). Effort M.
7. **Optional, key-gated:** USAJOBS (US federal; public data and redistribution allowed [V]), Arbeitsagentur (Germany [T]). Config entries `HD_USAJOBS_KEY`, off by default. Effort S each.

**Recommendation for A:** build items 1 to 4 first; they alone turn a fresh install from "three remote-job feeds" into "hundreds of employer boards".

**Estimate:** A overall L (about 4 days for items 1 to 5).

**Files:** `server/src/ingest.ts` (split into `server/src/ingest/index.ts`, `ats.ts`, `aggregators.ts`, `hn.ts`, `jsonld.ts`, `discover.ts`), `server/src/db.ts` (new `boards` table), `server/src/repo.ts` (`upsertJob`, registry helpers), `server/src/config.ts` (`HD_BOARDS_FILE`, `HD_BOARDS_URL`, `HD_USAJOBS_KEY`), `server/src/index.ts` (first-batch scan), `server/src/app.ts` (scan rate limit per source), new `data/boards.seed.json`, new `scripts/discover-boards.mjs` (operator-run discovery that writes the seed file), `server/src/fixtures/{smartrecruiters,recruitee,teamtailor,personio,workable,hn}.*`, `server/src/ingest.test.ts`.

---

## B. Employer supply without fake data

### B.1 What can honestly be offered to a first employer

A self-hosted instance cannot promise candidates. It can honestly promise:

1. A public company page listing the roles it already shows (read from the employer's own ATS), with source attribution and apply links that still go to the employer. No cost, no effort for the employer, immediate.
2. Dumpty's structured hiring brief and criteria tooling, which is useful even with an empty candidate pool, and shortlists from candidates who opted in on this instance.
3. Consent-only intros: nobody is contacted unless the candidate says yes (existing behaviour), no per-hire fee, and they own the data (export and delete exist in `account.ts`).
4. Webhooks and an inbound ATS endpoint (`POST /api/ats/candidates`) already exist.
5. Honest aggregate signals once real candidates exist, for example "N candidates saved your roles this month", shown only when N is at least 3, matching the existing "3 or more peers" rule for pay estimates.

What must not be presented: fictional candidates as real (D5). Default `HD_DEMO_DATA=off` outside localhost and make seed candidates invisible to employer shortlists unless demo mode is on.

### B.2 Claim-your-listing flow (no fake data, no mass messaging)

1. Public company page `/c/{slug}` is generated for each `company` found on ATS-ingested jobs. It states "Roles shown from {provider} careers page. Is this your company? Claim it."
2. **Instant preview:** the employer pastes a careers URL or domain; `detectAts` finds the board and shows "we found N open roles" in seconds. This is the one-click "we found your roles" experience, triggered by the employer, never by us emailing them.
3. **Proof of control (choose any):** a DNS TXT record `humpty-verify={token}` on the company domain; a file at `https://{domain}/.well-known/humpty-verify.txt`; or an email link to an address on that domain (needs working SMTP; blocked on Render free, D4). DNS and well-known are the same pattern Google Search Console uses [U: pattern knowledge, not read here]. The domain comes from the job `absolute_url` host when it is not the ATS host, or from what the employer types.
4. **After claim:** roles keep their ATS source but gain `claimed_by`. The page shows "Apply with Humpty" next to the employer's own apply link. The existing employer flow (brief, shortlist, intro) attaches to the claimed role. JSON-LD `JobPosting` may now be emitted for claimed roles only (Google policy above).
5. **Candidate-initiated invite:** on any unclaimed company page, "Invite this company" opens a pre-filled `mailto:` in the candidate's own mail client with a short note and the instance link. Zero automated sending, zero cost, one human to one human.
6. **Operator review queue** for the first claims (an `admin` flag exists nowhere today **[U]**; add a simple `HD_ADMIN_EMAIL` setting).

**Recommendation:** build 1 to 4 and the invite link; skip email-based verification until SMTP works on the chosen host.

**Estimate:** M to L (about 3 days including public pages from section G).

**Files:** `server/src/db.ts` (`companies`, `claims` tables), `server/src/repo.ts`, new `server/src/claims.ts`, new `server/src/routes/public.ts` (company pages, preview), `server/src/routes/dumpty.ts` (attach claimed roles), `server/src/seed.ts` (no seed candidates visible to employers when demo is off), `server/src/config.ts` (`HD_DEMO_DATA`, `HD_ADMIN_EMAIL`), `web/src/pages/` (claim UI, company page), `shared/types.ts`.

---

## C. A brain with no cost

### C.1 How the server talks to the LLM today

`config.ts`: `HD_LLM` (`ollama` default, `openai`, `off`), `HD_LLM_URL` default `http://localhost:11434`, `HD_LLM_MODEL` default `qwen3.5:4b`, `HD_LLM_KEY`. In `llm.ts` the OpenAI-compatible path is `${HD_LLM_URL}/v1/chat/completions` and the probe is `${HD_LLM_URL}/v1/models`; for `openai` the probe marks the model available whenever the call succeeds. The brain makes at most two calls per turn: a streamed reply and a JSON extraction, and always has a rules-based fallback after 12 s. That design is already "graceful offline fallback". What blocks free endpoints:

- **Path is hard-wired** to `/v1/...`. Provider base URLs found:
  - Groq: `https://api.groq.com/openai/v1` [V] works with the current code if you set `HD_LLM_URL=https://api.groq.com/openai`.
  - OpenRouter: `https://openrouter.ai/api/v1` [U: not read; consistent with its limits page host], so `HD_LLM_URL=https://openrouter.ai/api` would work.
  - Gemini: `https://generativelanguage.googleapis.com/v1beta/openai/` [V]. This has no `/v1/` segment, so the current code cannot use it without a change.
- **Embeddings** are Ollama-only, so a hosted-only setup silently loses semantic scoring.

### C.2 Options, with real limits and terms

| Option | Cost to operator | Limits and terms found | Privacy | Fit with `llm.ts` | Evidence |
|---|---|---|---|---|---|
| **Local Ollama** | Hardware only | Exposes OpenAI-compatible `/v1` with a placeholder key [V] (the 2024 page calls it experimental) | Best: data stays on the machine | Already the default | [V] ollama.com/blog/openai-compatibility |
| **In-browser WebGPU (WebLLM)** | Zero for the operator; user downloads weights once | Apache-2.0; OpenAI-style API in the browser; JSON mode; Web Worker and Service Worker engines [V]. Browser support: a third-party summary dated Aug 2026 puts WebGPU at about 84% of global page views, mostly Chrome on Android; Firefox and desktop Safari partial [T]. Rough VRAM for 4-bit Qwen3 0.6B / 1.7B / 4B is about 1.4 / 2.0 / 3.4 GB per a third-party config, blogs say more [T]. | Best: never leaves the device | Needs the relay design in C.4 | [V] github.com/mlc-ai/web-llm |
| **Transformers.js (WebGPU or WASM)** | Zero | Already a dependency of `web` (Whisper). `device: 'webgpu'` option; page says WebGPU still experimental in many browsers; text-generation task lists Qwen3 and Gemma among architectures [V] | Best | Same relay | [V] huggingface.co/docs/transformers.js |
| **Groq** | Free plan | Official limits page did not render the free table [V-fail]. Third-party sources agree on roughly 30 requests/min, 14,400 requests/day, 6,000 tokens/min for `llama-3.1-8b-instant`; one reports 500,000 tokens/day [T]. Limits per organisation; check the console **[U]**. Base URL [V]. | Chat text goes to Groq; their data terms not read **[U]** | Works with `HD_LLM_URL=https://api.groq.com/openai` | [V] console.groq.com/docs/openai; [T] limits |
| **Google Gemini API (AI Studio)** | Free tier | Free limits page lists per-model RPM, TPM, RPD, "not guaranteed", per project, reset midnight Pacific [V] (the models shown were unfamiliar to me; read the live page). **Terms: free (unpaid) usage may be used to improve Google products and reviewed by humans; "Do not submit sensitive, confidential, or personal information to the Unpaid Services"; unpaid services may not be offered to users in the EEA, UK or Switzerland; 18+ only** [V] | Poor for a candidate-facing public instance | Needs a configurable path (not `/v1/`) | [V] aistudio.google.com/docs/terms, /docs/openai |
| **OpenRouter free models** (`:free` ids) | Free | 20 requests/min; 50 requests/day with under 10 credits purchased, 1,000/day with 10 or more [V] | Provider-dependent logging **[U]** | Works with `/api` base | [V] openrouter.ai/docs/api-reference/limits |
| **Cerebras** | Trial credits | "Free Trial" is $5 of credits, with listed per-model RPM/TPM caps (for example `gpt-oss-120b` 5 RPM, 1M tokens/day) [V]. That is a trial, not a standing free tier. | Terms not read | `/v1` base URL not shown on the page **[U]** | [V] inference-docs.cerebras.ai |
| **Cloudflare Workers AI** | Free allocation | 10,000 neurons/day free, $0.011 per 1,000 beyond, reset 00:00 UTC [V]. OpenAI-compatible endpoint not confirmed **[U]**. | Not read | Unknown | [V] developers.cloudflare.com |
| **Bring your own key (per user)** | Zero for operator | User pastes a key; calls go from the browser (CORS support per provider **[U]**) or via a server proxy that does not store the key | User's choice | Browser path needs the relay; proxy path works today with a per-request key | design |
| **Rules brain (`HD_LLM=off`)** | Zero | Already exists | Best | Already built | repo |

Two further caveats: free tiers change often and every limit above should be re-read before it goes in a README; and several free endpoints use prompts for model improvement, which is incompatible with a hiring product that handles career histories unless the user opts in.

### C.3 Recommended default order and exact config

Order tried at startup and in the browser, first that works wins:

1. **Local Ollama** if `http://localhost:11434` answers (already the default). Config unchanged.
2. **In-browser WebGPU model** if the visitor's browser has WebGPU and the instance has no server LLM: the candidate's own device does the work, and the server learns only the final extracted facts.
3. **Operator-configured hosted endpoint**, only if the operator has read the provider's privacy terms; recommended for a private or friends instance, not for a public candidate-facing one. Example (Groq): `HD_LLM=openai`, `HD_LLM_URL=https://api.groq.com/openai`, `HD_LLM_MODEL=llama-3.1-8b-instant` **[T for model id]**, `HD_LLM_KEY=...`.
4. **User-supplied key**, per session, never stored server-side.
5. **Rules brain** (always available, today's fallback).

Proposed config surface: `HD_LLM=auto|ollama|openai|off`, `HD_LLM_CHAT_PATH` (default `/v1/chat/completions`), `HD_LLM_MODELS_PATH` (default `/v1/models`, empty to skip the probe), `HD_LLM_PRESET=groq|openrouter|gemini|cerebras` that fills URL, paths and a privacy warning, `HD_EMBED=ollama|local|off`.

### C.4 Making the browser model real (design)

`streamChat` and `completeChat` are the only two seams. Introduce an `LlmTransport` interface with three implementations: server fetch (today), client relay, none. In relay mode the agent generator emits an SSE event `{type:'llm_request', id, messages, json}`; the web client runs WebLLM in a Web Worker, then `POST /api/chat/llm-result {id, text}`; the server holds a promise in an in-memory map keyed by `id` with the existing 12 s timeout, falling back to the rules reply. Single-process only (matches current SQLite constraint). Unverified end to end: I did not prototype it **[U]**.

### C.5 Embeddings with no Ollama

`embed.ts` is Ollama-only. Options: run an ONNX MiniLM-class model in the Node process through `@huggingface/transformers` (already in the monorepo; Node support not confirmed on the page I read **[U]**), or call the Gemini or other OpenAI-compatible `/embeddings` where terms allow. Keep the TF-IDF fallback.

**Estimate:** presets, path config, `auto` mode and the DEPLOY.md fix: S. Browser relay with WebLLM: L. In-process embeddings: M.

**Files:** `server/src/llm.ts` (paths, `auto`, transport), `server/src/config.ts`, `server/src/brain/agents.ts` and `server/src/mock.ts` (no change if transport seam is used), `server/src/embed.ts`, `server/src/app.ts` (`/api/chat/llm-result`), `web/src/hooks/useAgentChat.ts` (handle `llm_request`), new `web/src/brain/webllm.worker.ts`, `web/package.json` (add `@mlc-ai/web-llm`), `docs/DEPLOY.md` (fix D3).

---

## D. Zero-operator hosting

### D.1 Constraints that decide everything

Node 24 with `node:sqlite` (flag `--experimental-sqlite` in the Dockerfile), one writer process, state in one file under `HD_DATA_DIR`, optional SMTP, long-lived timers for scans and digests. That rules out Cloudflare Workers (no `node:sqlite`, no raw SMTP sockets; **[U]** not tested) and anything that scales to zero without a persistent disk.

### D.2 Options, honestly

| Host | Free or near-free? | SQLite persistence | Other limits found | Evidence |
|---|---|---|---|---|
| **Oracle Cloud Always Free** | Free | Real disk: 200 GB block total across boot and block volumes | 2 AMD micro VMs, plus Ampere A1 at 2 OCPU and 12 GB; 10 TB/month egress. **Idle instances may be reclaimed** (7-day 95th-percentile CPU under 20% and network under 20%, plus memory under 20% for A1). Needs an account with a card **[U: not on the page read]**. Manual VM setup, no deploy button. | [V] docs.oracle.com Always Free |
| **Raspberry Pi or home server** | Hardware | Real disk | Needs port forwarding or a tunnel; residential IP; the app runs there with the existing compose file **[U: Docker file unrun, per README]** | repo |
| **Fly.io** | Not free: new accounts get $1 credit without a card; $5/month allowance after adding a card; up to 3 Machines | Volumes: one volume per machine, one region, no replication, daily snapshots kept 5 days by default, $0.15/GB-month | Smallest shared-cpu-1x 256 MB about $2.19/month continuous | [V] docs.fly.io/about/pricing, /volumes/overview |
| **Railway** | Free plan with $5 usage/month, no card; per-service 0.5 GB RAM, 1 vCPU, 0.5 GB volume | Volume 0.5 GB on Free; Hobby $5/month, 5 GB | Trial and free plan semantics vary; templates button format not found on the page | [V] docs.railway.com plans |
| **Render** | Free web service | **No persistent disk on free; local SQLite lost on every redeploy, restart or spin-down**; spins down after 15 min idle, about a minute to wake; 750 hours/month; **blocks outbound SMTP ports 25/465/587**; free Postgres expires after 30 days | Disks need a paid instance; one instance only; no zero-downtime deploys with a disk | [V] render.com/docs/free, /docs/disks |
| **Koyeb** | One free instance | **Volumes cannot attach to free instances**; scale to zero after 1 hour | 512 MB, 0.1 vCPU | [T] only |
| **Hugging Face Docker Space** | Free tier | "Data written on disk is lost whenever your Docker Space restarts"; persistence via a storage bucket or external DB; port 7860 | Free hardware specs not read **[U]** | [V] huggingface.co/docs/hub/spaces-sdks-docker |
| **Cloudflare Containers** | Paid only: Workers Paid $5/month | Disk persistence not stated on the page | Free plan shows N/A | [V] developers.cloudflare.com/containers |
| **GitHub Codespaces** | 120 compute hours and 15 GB storage a month on GitHub Free | Disk persists with the codespace | Meant for development, not always-on; idle behaviour not on the page; the visitor needs a GitHub account | [V] docs.github.com Codespaces billing |

Honest summary: **persistent, always-on, free** is only Oracle (with reclamation risk) or hardware you own. Everything else costs about $2 to $7 a month or loses data. The "try it in 10 minutes" path is Codespaces or local `npm run dev`. For persistence on ephemeral hosts, the repo already has `npm run backup` and `HD_BACKUP_HOURS`; a restore-on-boot from object storage would be needed (see below).

### D.3 What to ship

1. `render.yaml` Blueprint and a "Deploy to Render" button. The button form is `https://render.com/deploy?repo=<repo-url>` and public repos work out of the box [V]; file location is **[U]** (check the Blueprint spec). Document that it needs a paid instance with a disk because SQLite on free is ephemeral.
2. `fly.toml` with a mounted volume `/data`, one machine only (single-writer SQLite).
3. `deploy/oracle/cloud-init.yaml` that installs Docker, clones, builds, and runs compose with `HD_BACKUP_HOURS=24`. Highest value if "free forever" matters.
4. `.devcontainer/devcontainer.json` so "Open in Codespaces" gives developers a private working demo (port exposure behaviour **[U]**).
5. A "Pi/home server" page in `docs/DEPLOY.md` with a tunnel note.
6. **Persistence for ephemeral hosts:** optional `HD_BACKUP_URL` (S3-compatible or a signed `PUT`) so `backup.ts` uploads each backup and boot restores the newest if the DB is empty. This one change makes free ephemeral hosts survivable and is the real "zero-operator" feature **[U: design only]**. A mail HTTP API option (to dodge D4) would also help on Render.

**Estimate:** S for the templates (4 files), M for backup-to-bucket restore, S for an HTTP-mail option.

**Files:** `render.yaml`, `fly.toml`, `deploy/oracle/cloud-init.yaml`, `.devcontainer/devcontainer.json` (all new), `server/src/backup.ts`, `server/src/backup-cli.ts`, `server/src/index.ts` (restore on empty DB), `server/src/mailer.ts` (HTTP provider), `server/src/config.ts`, `docs/DEPLOY.md`, `README.md` (deploy buttons).

---

## E. Federation as a real USP

### E.1 Verdict first

Worth building, in two stages, and only the first now.

- **Stage 1 (build): a signed directory of ATS boards ("pointers, not payloads").** Instances exchange `{provider, token, company, domain}` facts. Each receiver fetches jobs itself from the employer's own endpoint. Consequences: no redistribution or copyright question (we publish facts, not job text), no spam path (a fake board returns nothing), it bootstraps both discovery (section A.2) and the "fresh install is full" feel, and it needs no trust in peers beyond not wasting your scan budget.
- **Stage 2 (defer): native listings and claimed roles across instances.** The value requires employers who list natively. Today there are none. Build it after one instance has real native employers.
- **Not worth building: ActivityPub or Nostr.** No settled federated job vocabulary exists on ActivityPub; the closest are BizzFed and Nolto, both full social networks [T]. Nostr's NIP-99 `kind:30402` classified listings can carry a job but defines no job tags and it is a draft [V]. Both add protocol surface with no users to justify it. Plain HTTPS JSON plus Ed25519 is smaller and fits the stack.

Honesty check on the "network effect" claim: there is one instance today. Until there are several, the realistic benefit of Stage 1 is that a community-maintained boards file (a file in a public repo) acts as "federation of one" and gives every new install a full directory on day one with no hosting at all.

### E.2 Minimal protocol

Transport: HTTPS GET, JSON. Identity: one Ed25519 key per instance, stored in `kv`. Node supports Ed25519 `sign`/`verify` and `generateKeyPair` natively [V] nodejs.org crypto, so no dependency. RFC 9421 HTTP Message Signatures also lists Ed25519 [V] but is heavier than needed; skip it.

```
GET /.well-known/humpty-dumpty
{ "v": 1, "name": "...", "url": "https://...", "keyId": "k1",
  "publicKey": "<base64url raw ed25519>",
  "feeds": { "boards": "/federation/boards.json", "listings": "/federation/listings.json" } }

GET /federation/boards.json
{ "payload": "<JSON string>", "keyId": "k1", "sig": "<base64url signature over the exact UTF-8 bytes of payload>" }

payload = { "v": 1, "generatedAt": "...", "validUntil": "...",
  "items": [ { "provider": "greenhouse", "token": "example", "company": "Example Ltd",
               "domain": "example.com", "lastOkAt": "..." } ] }
```

Signing the exact `payload` string avoids canonical-JSON ambiguity. Listings feed (Stage 2) items: `{id, company, domain, title, summary(<=500 chars), location, remote, pay?, applyUrl, postedAt, expiresAt, claim:{method, checkedAt}}`.

### E.3 Trust and spam controls

- **Operator allow-list** `HD_PEERS=https://a.example,https://b.example`; trust on first use pins the key; key change requires operator action. Peers' suggested peers are shown, never auto-followed.
- **Verify, do not trust:** a board is accepted only after our own `GET` against the provider returns jobs. A listing's `claim` is re-verified by fetching the domain's `/.well-known/humpty-verify.txt` ourselves. A peer cannot assert anything we cannot check.
- Zod schema on every inbound item; caps (items, bytes, field lengths); https only; reuse the existing webhook SSRF guard for every fetched URL; `validUntil` and TTL (for example 14 days for listings, my design choice); items drop when the peer drops them (same pruning pattern as `ingest.prune`); per-peer quota and a kill switch; "from the network" label in the UI; per-instance hide and report.
- **Licence rule:** only employer-origin items are exportable. A constant per source marks aggregators (Remotive, Himalayas, Arbeitnow, Jobicy, Adzuna) as `exportable: false` because their terms forbid or do not clearly permit passing on [V for Remotive, Himalayas; unstated for Arbeitnow]. USAJOBS public data is redistributable [V] but off by default. HN-derived items are pointers to the HN comment only.

### E.4 Privacy rules

- The export surface is an allow-list serializer with a compile-time type that cannot contain a candidate field; a test seeds candidates, users and emails and asserts none of their strings appear in any federation response.
- Candidates, applications, intros, votes, outbox, profiles and users have no federation endpoint, in any stage.
- "Apply" on a federated listing is a plain link to the origin's public job page. The candidate then decides whether to create an account there. Consent to move a profile between instances is a separate future feature requiring an explicit candidate action; it is out of scope here.

### E.5 Build plan (days)

1. Key generation, `/.well-known/humpty-dumpty`, `/federation/boards.json` export, signature tests (S to M).
2. Import: peer config, fetch, verify-then-register boards, UI label, registry `origin = peer` (M).
3. `HD_BOARDS_URL` pointing at a community-maintained file in a public Git repo (the owner creates it), bundled `data/boards.seed.json` as offline fallback (S).
4. Two-instance integration test: two servers on `:memory:` databases exchange boards (S).
5. Later: native listings with claim re-verification and TTL (M).

**Estimate:** Stage 1 M (about 2 days). Stage 2 M to L.

**Files:** new `server/src/federation.ts`, `server/src/routes/federation.ts`, `server/src/federation.test.ts`; `server/src/db.ts` (`peers`, uses `boards`), `server/src/config.ts` (`HD_FEDERATION`, `HD_PEERS`, `HD_INSTANCE_NAME`, `HD_BOARDS_URL`), `server/src/app.ts` (mount, well-known route), `shared/types.ts` (federation item types), `docs/FEDERATION.md` (protocol, written when built).

---

## F. Self-improvement without sending private data anywhere

### F.1 What exists

Votes add +/-5 to a job score (`matching.ts` line 116). `buildPreference` learns skill and seniority tendencies from employer save/pass, clamped to +/-6 points. There is no log of what was shown, no outcome tracking, no evaluation set beyond `matching.test.ts` assertions and seed data.

### F.2 A safe loop

All data stays in the instance's SQLite; nothing leaves it by design.

1. **Signal log** (new table `signals`): `user_id, kind (save|pass|apply|intro_accepted|intro_declined|interview_helpful|interview_unhelpful|outcome), subject_id, position, features (the six breakdown scores shown at the time), created_at`. Logging the displayed features and rank position is what makes later learning honest: you can reconstruct what the person saw.
2. **Per-user personal reranker:** a small regularised logistic regression on the existing match-breakdown features (skills, seniority, location, salary, semantic, goals) plus bounded per-skill biases, trained in process on that user's own signals. Safety rails (design parameters, to be tuned, not measured values): off until at least 15 signals; blended in proportionally to signal count; every learned weight clamped to a band around the shipped default; dealbreakers and hard caps stay outside the learned part.
3. **No cross-user learning by default.** An instance-level reweighting from aggregates is possible when at least a minimum cohort exists (k-anonymity), but raw signals never leave the instance and weights are never exchanged with peers (poisoning risk, little gain).
4. **Exploration slot:** one result in ten from outside the learned ranking, so the model can still discover what the user did not click and position bias is observable.
5. **Interview improvement:** store mock-interview feedback helpful/unhelpful per question template; rotate templates by success rate; keep a bounded bandit so a bad template cannot starve the rest. Prompt variants for the interviewer are chosen the same way and always run against the golden transcripts first.
6. **Rights:** include `signals` in the JSON export and in the hard-delete path in `account.ts`.

### F.3 Evaluation set and regression gate

- **Golden ranking set (needs the owner's judgement):** for example 12 profiles by 5 to 8 jobs each, relevance labelled 0 to 3 by a human; metrics NDCG@5 and precision at 3. Committed as `server/src/eval/golden.json`.
- **Invariant property tests** that already express the product's promises, run on every change: ranking does not change when names are permuted; visa need never changes score or rank (README says it never does); a failed must-have caps fit at Partial; a dealbreaker pushes a job down; adding a matching skill never lowers a score; learned adjustments stay inside their clamp.
- **Interview extraction set:** about 20 transcripts with expected JSON facts (title, years, skills, location, pay), scored by field-level F1 for both the rules brain and the configured LLM; the rules brain must pass the same fixtures so the offline fallback does not rot.
- **Gate:** an updated personal reranker is accepted only if it improves held-out log-loss on that user's time-split signals and the golden-set NDCG does not drop more than a set tolerance; otherwise keep the previous weights. Add `npm run eval -w server` and a CI step.
- Honest limit: with tens of signals per person the learning is weak and noisy. The rails above exist to make it harmless, not to make it strong.

**Estimate:** signal log + invariant tests + eval runner: M. Personal reranker + gate: M. Interview bandit: S.

**Files:** `server/src/db.ts` (`signals`), new `server/src/learn.ts`, `server/src/matching.ts` (accept learned weights), `server/src/routes/explore.ts` and `server/src/services.ts` (write signals), `server/src/routes/account.ts` (export and delete), `server/src/mock.ts`, new `server/src/eval/{golden.json,run.ts,invariants.test.ts}`, `server/package.json` (script), `.github/workflows/ci.yml`.

---

## G. Discovery without spam

Rule for everything below: no automated posting, no mass messaging. Every outbound human-to-human act is done by a person.

1. **Try without an account.** Hacker News's Show HN rules say projects people can try without sign-up or email get more feedback, sign-up pages do not qualify, asking for upvotes is not allowed, and one-off quick projects are rejected [V] news.ycombinator.com/showhn.html. A guest demo with the fictional data in a clearly labelled sandbox (read-only or session-scoped, reset on a schedule) is the single most important discovery feature. Also fixes D1's sign-up-gating concern for the live job list.
2. **Public, crawlable pages:** `/c/{slug}` company pages and `/j/{id}` job pages rendered on the server (the SPA has none), `sitemap.xml`, `robots.txt`, per-page Open Graph tags, and `JobPosting` JSON-LD **only for claimed or employer-listed roles** (policy above). Ingested ATS jobs get attribution and a link, no JSON-LD.
3. **Open recruiting badge:** `GET /badge/{company}.svg` ("Hiring on Humpty, N roles") that links to the company page. Employers paste one line into a README or careers page. Optional "UK licensed sponsor" badge sourced from the Home Office register [V exists; licence **[U]**].
4. **Embeddable widget:** a small script or iframe `GET /embed/{company}` listing open roles, with a "Powered by Humpty & Dumpty" link.
5. **Feeds for others to subscribe to:** RSS/JSON feed per company and per tag (only employer-origin or claimed roles, same licence rule as federation).
6. **Open-source directories (human-submitted):** awesome-selfhosted requires a tagged release first made more than 4 months ago, a free licence, active maintenance, and **bans machine- or LLM-generated contributions** [V] github.com/awesome-selfhosted CONTRIBUTING; so the owner must write the entry by hand, and a tagged release must be cut first. Other directories (Product Hunt, AlternativeTo, OpenAlternative, GitHub topics such as `self-hosted`, `recruiting`) were not read **[U]**; check each one's rules before submitting.
7. **Candidate-initiated invites** (section B.2 item 5).
8. **Honest comparative positioning** in README and site: no use of the rival's name in metadata, ads or search keywords; the existing README disclaimer stays.

**Estimate:** public pages, sitemap, badge, widget: M to L. Guest demo mode: M. Feeds: S.

**Files:** new `server/src/routes/public.ts` (pages, sitemap, robots, badge, embed, feeds, JSON-LD for claimed roles), `server/src/app.ts` (mount before the SPA fallback at lines 119), `server/src/auth.ts` (guest session), `server/src/seed.ts` (sandbox reset), `web/index.html` (meta), `web/src/pages/landing/*` (try-now button), `README.md` (badge, deploy buttons).

---

## Prioritised build order for the next week

Goal: a fresh install is useful in the first minute, then gets better by itself. Ordered by impact on "feels alive", cheapest first.

| Day | Build | Why now | Effort |
|---|---|---|---|
| 1 | Fix D1, D2, D3 (Remotive cadence, Jobicy new endpoint and attribution, `/v1` doc bug); `boards` table; `upsertJob` refresh; raise caps | Compliance first; unlocks everything after | S to M |
| 1 to 2 | Board registry loader + bundled `data/boards.seed.json` + first-batch scan at boot; add SmartRecruiters, Recruitee, Teamtailor RSS mappers with fixtures | The biggest "alive" lever: a pre-filled registry. The seed file itself needs the owner to run the discovery script once (see list below) | M |
| 2 | `detectAts` (paste a careers URL) and instant preview | Employer and candidate both see value in seconds; also feeds discovery | S to M |
| 3 | `HD_LLM=auto`, provider presets, configurable paths; fix `embed` fallback; WebGPU capability flag | Brain works with zero setup; blocks removed for Groq/Gemini/OpenRouter | S |
| 3 to 4 | Guest demo mode; public company and job pages; sitemap; badge | Gives people something to try (Show HN rules) and something for search engines to index | M to L |
| 4 | Deploy templates: `render.yaml`, `fly.toml`, Oracle cloud-init, devcontainer; backup-to-bucket restore | "One click to a running instance" | S to M |
| 5 | Claim flow (DNS and well-known) with operator review | Turns ingested companies into real employers, no fake data | M |
| 6 | Signal log, invariant tests, golden-set runner; personal reranker behind a flag | Safe self-improvement; evaluation gate before any learning ships | M |
| 7 | Federation Stage 1: keys, well-known, boards export and import, two-instance test | USP with the lowest risk; adds `HD_BOARDS_URL` community directory | M |

Deferred past the week: browser WebLLM relay (L), HN thread ingester (M, slot in Day 2 if time allows), JSON-LD reader, native-listing federation, USAJOBS/Arbeitsagentur connectors, probing discovery from the sponsor registers.

---

## Things that genuinely cannot be automated (the owner must do these)

1. **Create the accounts and keys.** Any host (Render, Fly, Oracle, Railway), a domain and its DNS, an email or SMTP provider (and SPF, DKIM, DMARC), any LLM key (Groq, Google AI Studio, OpenRouter), a USAJOBS key if wanted, a GitHub org or repo for the community boards directory. This research created none.
2. **Choose and pay for hosting** where persistence needs it (about $2 to $7 a month on the paid-adjacent options above, or run Oracle or a Pi). Decide whether the public instance may use a free LLM endpoint at all, given privacy terms (Gemini's free terms forbid EEA/UK/CH users and personal information [V]).
3. **Seed the board directory once.** Run the discovery script (rate-limited, hours of wall clock), review the output, commit it. A person should sanity-check that tokens belong to the intended companies.
4. **Label the golden ranking set** (relevance judgements are human).
5. **Legal and policy:** privacy policy and named data controller, employer terms (authority to post and claim), takedown and abuse contact, GDPR handling for a public instance (`docs/DEPLOY.md` section 7 already says you are the controller), and a decision on accepting aggregator terms (Remotive, Himalayas, Jobicy, Adzuna). Contact Remotive or Himalayas yourself if more volume or redistribution is wanted; Arbeitnow asks commercial users to contact the author [V].
6. **Human launch acts:** Show HN post, awesome-selfhosted entry (hand-written, after a tagged release older than 4 months), directory submissions, a cut GitHub release, demo video. No automated posting.
7. **The first employers and first candidates.** Real people from the owner's own network, contacted one to one. Software can make them welcome; it cannot summon them.
8. **Moderation:** reviewing claims early, handling reports and removal requests.
9. **Verify the `[U]` items before shipping them as claims:** Workable widget behaviour, Algolia HN limits and tag, Common Crawl index at volume, WDC/Wikidata seed queries, Render Blueprint file location, Codespaces port behaviour, Groq and OpenRouter data terms, UK sponsor register columns and licence, WebGPU coverage today.
10. **Brand decision:** keep the "independent, not affiliated" stance in all public copy.

---

## Appendix: source register (what to re-read before launch)

- Greenhouse Job Board API: https://docs.greenhouse.io/job-board.html [V]
- Lever Postings API: https://github.com/lever/postings-api [V]
- Ashby public job posting API: https://developers.ashbyhq.com/docs/public-job-posting-api [V]
- SmartRecruiters Posting API: https://developers.smartrecruiters.com/docs/posting-api [V partial] and a live GET to `https://api.smartrecruiters.com/v1/companies/smartrecruiters/postings` [V]
- Recruitee offers: https://docs.recruitee.com/reference/offers [V]
- Personio open positions: https://developer.personio.de/docs/retrieving-open-job-positions [V]
- Teamtailor RSS: https://support.teamtailor.com/en/articles/11171756-rss-feed-how-to-guide [V]
- Workable: https://workable.readme.io/reference/jobs [V: needs token]; keyless widget [T] https://dev.to/zsevic/integration-with-workable-public-jobs-api-3nk4
- ATS roundup (secondary): https://cavuno.com/blog/ats-platforms-public-job-posting-apis.md [T]
- Remotive: https://github.com/remotive-com/remote-jobs-api [V]
- Arbeitnow: https://www.arbeitnow.com/blog/job-board-api [V]
- Jobicy: https://jobicy.com/jobs-rss-feed [V]
- Himalayas: https://himalayas.app/docs/remote-jobs-api [V]
- Hacker News API: https://github.com/HackerNews/API [V]; Algolia: https://hn.algolia.com/api [T/U]
- USAJOBS terms: https://developer.usajobs.gov/guides/terms-of-service [V]
- Arbeitsagentur Jobsuche (community): https://github.com/bundesAPI/jobsuche-api [T]
- Adzuna terms: https://developer.adzuna.com/docs/terms_of_service [V partial]
- Google JobPosting guidelines: https://developers.google.com/search/docs/appearance/structured-data/job-posting [V]
- Web Data Commons 2024 corpus: https://www.bwl.uni-mannheim.de/en/details/wdc-json-ld-microdata-rdfa-data-corpus-2024-published/ [T]
- Common Crawl terms: https://commoncrawl.org/terms-of-use [V]
- Wikidata licensing and query service: https://www.wikidata.org/wiki/Wikidata:Licensing [V], https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual [V]
- UK licensed sponsors register: https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers [V]
- US DOL disclosure data: https://www.dol.gov/agencies/eta/foreign-labor/performance [V]
- Ollama OpenAI compatibility: https://ollama.com/blog/openai-compatibility [V]
- WebLLM: https://github.com/mlc-ai/web-llm [V]; Transformers.js: https://huggingface.co/docs/transformers.js/index [V]
- Groq OpenAI compatibility: https://console.groq.com/docs/openai [V]; limits via third parties [T]
- Gemini free-tier terms and limits: https://aistudio.google.com/docs/terms, https://aistudio.google.com/docs/rate-limits, https://aistudio.google.com/docs/openai [V]
- OpenRouter limits: https://openrouter.ai/docs/api-reference/limits [V]
- Cerebras limits: https://inference-docs.cerebras.ai/support/rate-limits [V]
- Cloudflare Workers AI pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/ [V]; Containers: https://developers.cloudflare.com/containers/pricing/ [V]
- Render free tier: https://render.com/docs/free [V]; disks: https://render.com/docs/disks [V]; deploy button: https://render.com/docs/deploy-to-render [V]
- Fly pricing and volumes: https://docs.fly.io/about/pricing, https://docs.fly.io/volumes/overview [V]
- Railway plans: https://docs.railway.com/reference/pricing/plans [V]
- Oracle Always Free: https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm [V]
- Hugging Face Docker Spaces: https://huggingface.co/docs/hub/spaces-sdks-docker [V]
- GitHub Codespaces billing: https://docs.github.com/en/billing/concepts/product-billing/github-codespaces [V]
- Koyeb free instance and volumes: https://www.koyeb.com/docs/run-and-scale/scale-to-zero, https://www.koyeb.com/docs/reference/volumes [T]
- Nostr NIP-99: https://github.com/nostr-protocol/nips/blob/master/99.md [V]; RFC 9421: https://www.rfc-editor.org/rfc/rfc9421.html [V]; Node crypto Ed25519: https://nodejs.org/api/crypto.html [V]
- Federated job-board precedents: https://codeberg.org/Sliven/BizzFed, https://codeberg.org/fediverse/delightful-fediverse-apps [T]
- awesome-selfhosted contributing: https://github.com/awesome-selfhosted/awesome-selfhosted-data/blob/master/CONTRIBUTING.md [V]
- Show HN rules: https://news.ycombinator.com/showhn.html [V]
