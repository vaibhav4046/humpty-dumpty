# Matching, search, consent and pipeline API

Server changes for audit findings P3, P4, P5, P6, P8, P14 (tail), P15, P16 and bugs B14, B15, B16.
All routes need the session cookie. Candidate routes live under `/api/humpty`, employer routes under `/api/dumpty`. Errors are `{ "error": "<message>" }` with the HTTP status noted per route. Every change is additive unless it says "changed".

Examples use short placeholder values; field names and shapes are exact.

---

## 1. Candidate matching

### Fit rules (apply to `/feed`, `/matches`, `/jobs`, `/jobs/:id`, `/home`)

- **Seniority.** A role two or more levels below you is hard-demoted: capped at score 30 and hidden, `hidden: "seniority"`, gap text `Below your level (they want junior, you are senior)`. One level below is shown with the gap `A step below your level (mid)`. A role two or more levels above you is a stated stretch: capped at 44, gap `A stretch: they want staff, you are mid`. A junior role never outranks a senior one for a senior person.
- **Unrelated function.** A role whose function does not overlap yours is capped at 30 and hidden, `hidden: "unrelated"`.
- **Dealbreakers.** A role containing one of the person's own dealbreaker words is hidden, `hidden: "dealbreaker"`. In that person's own `hidden[]` list the gap names their own dealbreaker. The text is never returned to anyone else and never appears in counts or the employer side.
- **Fit label is a function of the score**: `Excellent` >= 82, `Strong` >= 68, `Good` >= 52, else `Partial`. Same inputs give the same label.
- **Work mode and place are separate.** `remoteModes` (e.g. `["remote","hybrid"]`) is used for work mode, the `locations` list (`CandidateProfile.locations?: string[]`) for place. A hybrid role in Manchester for someone in Leeds who wants hybrid gets reasons/gaps like `Hybrid suits you` and `Manchester is outside your area` as two separate statements.
- **Leadership.** `leadsPeople` and `leadershipEvidence` score roles that ask for leading or mentoring.
- **Learned adjustment.** `learnedAdjust` is applied inside matching as a bounded additive adjustment: clamped to +/-6, scaled by the person's learning weight, never applied to dealbreaker, visa or hard caps. Weight 0 (the default) gives results identical to before.
- **fitNote.** On candidate-side items `fitNote` is always `"Your fit for this role"`. On employer-side candidates it is `"Their fit for you"`.

### New fields on `JobMatch` / `FeedItem`

```jsonc
{
  "job": { "id": "job_1", "title": "Senior Frontend Engineer", "company": "Acme", "location": "Leeds", "remote": "hybrid", "salaryMin": 70000, "salaryMax": 85000, "currency": "GBP", "seniority": "senior", "source": "seed", "postedAt": "2026-11-20T09:00:00.000Z", "skills": ["React"], "description": "...", "url": "" },
  "score": 81, "fit": "Strong",
  "reasons": ["Your React and TypeScript match", "Hybrid suits you"],
  "gaps": ["Manchester is outside your area"],
  "fitNote": "Your fit for this role",
  "change": { "delta": -7, "previousScore": 88, "previousFit": "Excellent", "reason": "Because you removed GraphQL from your skills" }
}
```

- `fitNote`: string, always present.
- `change`: present only when this job's score moved since the last time we saw the profile. `delta = score - previousScore`. `reason` starts one sentence beginning `Because`, built from what changed in the profile, e.g. `Because you removed GraphQL from your skills.` (also: level, experience, location, work mode, pay, dealbreakers, goals, leadership evidence, visa answer; up to three joined by commas). Absent when nothing moved. Per-job last score is stored in `match_scores`.
- `hidden` (internal `JobMatch` only, visible through search `hidden[]` as `hiddenReason`): `"seniority" | "dealbreaker" | "unrelated"`.

---

## 2. Job search: `GET /api/humpty/jobs`

Query parameters (all optional):

| name | type | notes |
|---|---|---|
| `q` | string <= 120 | every word must appear in title, company, skills or description (case-insensitive) |
| `location` | string <= 80 | comma separated, any substring match on job location |
| `remote` | `remote` \| `hybrid` \| `onsite` | |
| `minSalary` | number >= 0 | compared with the top of the posted range, converted to `currency` |
| `currency` | 3 letters | currency `minSalary` and `sort=pay` are expressed in; defaults to the person's own |
| `seniority` | csv of `junior,mid,senior,staff,lead` | |
| `source` | csv, e.g. `seed,remotive` | exact source or `source:` prefix |
| `sort` | `match` (default) \| `recent` \| `pay` | `match` = score desc; `recent` = posted desc; `pay` = top pay desc, unpriced last |
| `limit` | 1..100, default 20 | |
| `offset` | >= 0, default 0 | |
| `includeHidden` | `true`/`false`, default false | adds a `hidden` array |

Request: `GET /api/humpty/jobs?q=react&remote=hybrid&minSalary=60000&sort=pay&limit=2`

Response 200:

```json
{
  "items": [ { "job": {}, "score": 81, "fit": "Strong", "reasons": [], "gaps": [], "take": "", "visa": "unknown", "salary": null, "tracked": false, "unseen": true, "bucket": "top", "fitNote": "Your fit for this role" } ],
  "total": 14,
  "limit": 2,
  "offset": 0,
  "sort": "pay",
  "hiddenCount": 9,
  "hiddenReasons": { "visa": 1, "dealbreaker": 2, "seniority": 3, "unrelated": 2, "passed": 0, "closed": 1 },
  "unpricedExcluded": 4,
  "ready": true,
  "needsSponsorship": false
}
```

- `total` counts visible results for the filters (use with `limit`/`offset` for paging). `hiddenCount` is the sum of `hiddenReasons` (so "9 more roles hidden: see why").
- `hiddenReasons` keys: `visa` (you need sponsorship and the post says it does not sponsor), `dealbreaker`, `seniority` (below your level), `unrelated`, `passed` (you voted it down), `closed` (listing closed). These are counts only. No dealbreaker text, no other user's data.
- `unpricedExcluded` is present only when `minSalary` is set: roles that match every other filter but state no pay (they are excluded; tell the user).
- `hidden` (only with `includeHidden=true`, max 50): same item shape plus `"hiddenReason": "seniority"` etc.

Errors: `400` for any invalid query value (`remote=moon`, `seniority=wizard`, `limit=1000`, `minSalary=abc`).

`GET /api/humpty/feed`, `/jobs/:id` and `/home` use the same rules and now carry `fitNote` and `change` on items. `/jobs/:id` returns `{ "item": FeedItem, "similar": [...] }` as before.

### `GET /api/humpty/matches` (changed: extra fields only)

`{ "matches": [ JobMatch + { "tracked": boolean, "change"?: MatchChange, "fitNote": string } ], "ready": boolean }`. Roles hidden by the hard rules above are no longer returned.

---

## 3. Consent card

### `GET /api/humpty/intros` (changed: `card` added)

```json
{
  "intros": [
    {
      "id": "intro_1", "status": "requested", "pitch": "Small team, real ownership...", "createdAt": "2026-12-01T10:00:00.000Z",
      "role": { "title": "Senior Frontend Engineer", "company": "Thistlefold Labs" },
      "card": {
        "roleTitle": "Senior Frontend Engineer",
        "company": "Thistlefold Labs",
        "pay": { "min": 70000, "max": 85000, "currency": "GBP", "label": "stated", "text": "GBP 70,000 to GBP 85,000 (stated by the employer)" },
        "location": "Leeds",
        "workMode": "hybrid",
        "fit": { "label": "Strong", "score": 74, "reasons": ["Your TypeScript and React match"], "gaps": [], "note": "Your fit for this role" },
        "pitch": "Small team, real ownership...",
        "willShare": ["name", "email", "skills summary"],
        "willNotShare": ["salary expectations", "dealbreakers", "goals", "other roles you track or apply to", "CV text"],
        "alreadyShared": false,
        "canRevoke": false,
        "revokeNote": "Contact details you already shared cannot be taken back: ..."
      }
    }
  ]
}
```

- `pay.label`: `"stated"` (the employer gave a range), `"estimated"` (estimated from similar postings; `text` says so) or `"not stated"` (`min`/`max` null, `text: "Pay not stated"`).
- `status`: `requested | accepted | declined | withdrawn`.
- `canRevoke` is true only when `status` is `accepted`. `alreadyShared` is true after accept or withdraw.
- `card` can be `null` if the role was deleted.

### `GET /api/humpty/summary`

```json
{ "pendingIntros": 1, "pendingIntroIds": ["intro_1"], "latest": { "id": "intro_1", "company": "Thistlefold Labs", "roleTitle": "Senior Frontend Engineer", "createdAt": "2026-12-01T10:00:00.000Z" } }
```
`latest` is `null` when nothing is pending. `GET /api/humpty/home` also now includes `pendingIntros` (number) and `pendingIntroIds`.

### `POST /api/humpty/intros/:id/revoke`

Body: none (or `{}`). Only after saying yes.

```json
{ "ok": true, "status": "withdrawn", "message": "Contact details you already shared cannot be taken back: the employer still has the email they received. Withdrawing tells them you are out, stops the pipeline entry and means they should not contact you again." }
```

Side effects: intro status becomes `withdrawn`; the employer's pipeline entry for that candidate becomes stage `withdrawn`; the employer gets an outbox email (subject contains "withdrew"). Show `message` to the user as is.

Errors: `404 intro not found` (also for other people's intros); `409 only an introduction you accepted can be withdrawn` (requested/declined); `409 you already withdrew from this introduction`. After a withdrawal the employer cannot request another intro for that candidate on that role (the intro request returns the existing `withdrawn` intro).

### `POST /api/humpty/intros/:id/decide` (unchanged shape)

`{ "accept": true|false }`. Now logs `intro_accepted` / `intro_declined` and, when the role has a `schedulingUrl`, appends `\n\nBook a time: <url>` to the intro email to both sides.

---

## 4. Employer shortlist

### `GET /api/dumpty/roles/:id/candidates`

Strictly best-first (score desc, then id). Response `{ "candidates": CandidateMatch[], "ready": boolean, "blind": boolean }`.

```json
{
  "candidateId": "u_1", "name": "Candidate M.Q.", "headline": "Senior Frontend Engineer", "currentTitle": "Senior Frontend Engineer", "currentCompany": "",
  "seniority": "senior", "yearsExperience": 9, "location": "Leeds", "skills": ["React"], "openness": "active",
  "fit": "Strong", "fitLabel": "Strong", "score": 77, "criteria": [], "summary": "", "recentlyStarted": false,
  "stage": "new", "source": "network", "isDemo": false,
  "mustHavesMet": "2 of 2",
  "topReasons": ["TypeScript and React both evidenced"],
  "gaps": ["No people leadership evidence"],
  "fitNote": "Their fit for you",
  "blind": true, "initials": "M.Q."
}
```

- `fitLabel` equals `fit`. `isDemo` is `source === "seed"`: show a "Demo" tag on true.
- `mustHavesMet`: `"x of y"` over the criteria flagged `must`. Missing must-haves apply a graded cap: each miss steps the label down; a candidate missing most must-haves cannot reach `Strong`. A junior cannot outrank a senior for a senior brief (seniority gap lowers the score and caps it).
- Leadership criteria (`has led or mentored engineers` style) are scored from `leadsPeople` and `leadershipEvidence`.
- `fitNote` is `"Their fit for you"`.

### Blind mode

New roles default to `blind: true` (existing roles keep their stored value). While blind and without consent: `name` is `"Candidate <initials>"` (e.g. `Candidate M.Q.`), `currentCompany` is `""`, `blind: true`, `initials` is set. After the candidate accepts the intro for that role, that candidate's name, employer and contact are revealed everywhere (shortlist, pipeline, board). The employer's exclude-by-name list still works in blind mode (it is applied to the real name server-side). Toggle per role: `PATCH /api/dumpty/roles/:id` with `{ "blind": false }`.

### `PATCH /api/dumpty/roles/:id` (changed)

Body fields (all optional): `blind: boolean`, `listed: boolean`, `schedulingUrl: string | null`.

```json
{ "blind": true, "listed": false, "schedulingUrl": "https://cal.example.com/odalys/30min" }
```

Response: `{ "blind": true, "listed": false, "schedulingUrl": "https://cal.example.com/odalys/30min" }` (`schedulingUrl` is `""` when unset).

`schedulingUrl` rules: `https` only; no `user:pass@`; host must look public (no localhost, no IP literals, no private ranges); max 300 chars; `null` or `""` clears it. Otherwise `400` with the reason. Role objects (`GET /roles`, `GET /roles/:id`) now include `schedulingUrl`. It goes into the intro email to both sides as `Book a time: <url>`.

### Save / pass: `POST /api/dumpty/roles/:id/candidates/:cid/save` and `/pass`

Body `{ "note"?: string <= 500 }` -> `{ "ok": true }`. The note is stored with the feedback. If the note mentions a skill or location word from the role, it is also passed to the learning log as the signal `note`; other notes are stored but not forwarded. `404 candidate not found`.

### Intro request: `POST /api/dumpty/roles/:id/candidates/:cid/intro` -> `{ "intro": { ... } }` (shape unchanged). Logs `intro_requested`.

---

## 5. Pipeline

`PipelineStage` is now `saved | intro_requested | intro_made | archived | hired | withdrawn`.

### `GET /api/dumpty/roles/:id/pipeline/board`

```json
{
  "stages": { "saved": [ { "id": "p1", "roleId": "r1", "candidateId": "u_1", "stage": "saved", "note": "good TypeScript", "updatedAt": "2026-12-01T10:00:00.000Z", "candidate": { "candidateId": "u_1", "name": "Candidate M.Q.", "fitLabel": "Strong", "stage": "saved" } } ], "intro_requested": [], "intro_made": [], "hired": [], "archived": [], "withdrawn": [] },
  "counts": { "saved": 1, "intro_requested": 0, "intro_made": 0, "hired": 0, "archived": 0, "withdrawn": 0 },
  "total": 1,
  "blind": true
}
```
(`candidate` is the full `CandidateMatch` shape from section 4.) `GET /roles/:id/pipeline` still returns the flat `{ "items": [...] }`.

### Move a candidate: `PUT` or `POST /api/dumpty/roles/:id/pipeline/:cid`

Both verbs do the same thing.

Request: `{ "stage": "hired", "note": "starts in March" }` (`note` optional, <= 500).

Response 200: `{ "entry": { "id", "roleId", "candidateId", "stage": "hired", "note": "starts in March", "updatedAt" }, "board": <same as GET .../pipeline/board> }`.

Errors:
- `400` unknown stage (not in the enum above).
- `404 not in pipeline` (save them first).
- `409 a hired candidate cannot move back to saved; archive them instead`.
- `409 intro stages change only through the consent flow` for `intro_requested`, `intro_made` and `withdrawn` (unless it is already that stage: no-op is allowed).
- `409 this candidate withdrew; you can only archive them`.

Moving to `saved`, `archived` or `hired` logs a learning signal (`save` for saved/hired, `pass` for archived), with the note when relevant.

---

## 6. Learning signals now logged (server side, no client change)

`vote_up`/`vote_down` (candidate vote), `track` (tracker status `saved`), `apply` (tracker status `applied`, or apply via expressInterest), employer `save`/`pass`, `intro_requested`, `intro_accepted`, `intro_declined`. Where known they carry the rank position the person saw and the feature numbers; employer-side signals carry the shortlist position. Candidate rank comes from the last list served by `/feed` or `/matches` (`shown:<user>` in kv). Learning weight 0 changes no scores.

## 7. Compatibility notes

- New DB pieces are additive: `roles.scheduling_url`, table `match_scores`.
- `/api/humpty/matches` and `/api/humpty/intros` are served by `routes/candidate.ts`, mounted before `routes/humpty.ts`, with the same shapes plus the new fields.
- Seed candidates and jobs still follow demo mode; `isDemo` labels them.
