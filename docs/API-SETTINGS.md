# Settings, learning and autopilot API

For the web engineers building the Settings screen. All routes are under `/api`, JSON in and out (`content-type: application/json` on every PATCH/DELETE with a body), cookie session like every other route. Errors are `{ "error": "<sentence>" }` with status 400 (validation), 401 (not signed in) or 403 (not admin).

## Per-user settings

### `GET /api/settings`  and  `PATCH /api/settings`

Both return the same shape. PATCH takes any subset of the settings (nested keys optional, unknown keys are refused with 400), validates it, saves it and returns the **full** new settings.

```json
{
  "settings": {
    "version": 1,
    "autopilot": { "enabled": false },
    "notifications": {
      "digest": "daily",
      "minFit": "Strong",
      "channel": "in-app",
      "quietHours": { "enabled": false, "start": "22:00", "end": "08:00", "timezone": "UTC" }
    },
    "feed": { "hideOlderThanDays": null, "exploration": true, "learnedRanking": true },
    "hiring": { "blindFirst": true }
  },
  "meta": { "emailAvailable": false, "isAdmin": true, "role": "candidate" }
}
```

Example PATCH body: `{ "autopilot": { "enabled": true }, "notifications": { "quietHours": { "enabled": true, "timezone": "Europe/London" } } }`.

| Key | Type / allowed values | Default | Meaning |
|---|---|---|---|
| `autopilot.enabled` | boolean | `false` | Opt-in. Humpty re-matches in the background and notifies you about new matches. |
| `notifications.digest` | `"off"` | `"daily"` | `"weekly"` | `"daily"` | How often this person hears from the server: autopilot notices and the scheduled digests (`HD_DIGEST_HOURS`) both follow it. `daily` = at most one a day, `weekly` = at most one a week, `off` = none. |
| `notifications.minFit` | `"Excellent"` \| `"Strong"` \| `"Good"` | `"Strong"` | Lowest fit label that may trigger a notification. |
| `notifications.channel` | `"in-app"` \| `"email"` | `"in-app"` | `email` is refused with 400 unless `meta.emailAvailable` is true. |
| `notifications.quietHours.enabled` | boolean | `false` | No notifications inside the window; held ones go out afterwards. |
| `notifications.quietHours.start` / `.end` | `"HH:MM"` 24-hour | `"22:00"` / `"08:00"` | Window may wrap midnight. Start is inclusive, end exclusive. |
| `notifications.quietHours.timezone` | IANA name, e.g. `Europe/London` | `"UTC"` | Use `Intl.DateTimeFormat().resolvedOptions().timeZone` from the browser. |
| `feed.hideOlderThanDays` | integer 1..365 or `null` | `null` | Hides postings older than this in the feed, search, home and companies, and in autopilot. Jobs you track and direct links stay visible. |
| `feed.exploration` | boolean | `true` | When on, `/feed` `top` gets 1 to 3 off-profile jobs at positions 3, 6 and 9, flagged `exploration: true`. Picked deterministically per day. Dealbreaker, seniority and visa-blocked jobs are never explored. |
| `feed.learnedRanking` | boolean | `true` | Personal learning on/off. Off also stops recording signals. |
| `hiring.blindFirst` | boolean | `true` | New roles start blind (names hidden) when on. The per-role `blind` flag (`PATCH /api/dumpty/roles/:id`) still overrides it. People who saved settings before this default changed keep their stored value. |

On a company account `notifications.digest` and `minFit` apply to the scheduled digest of each role (`channel` is not read there). An employer can send a digest for one role at any time with `POST /api/dumpty/roles/:id/digest`.

`meta.emailAvailable` says whether this server can send email at all; disable the "email" option in the UI when false. `meta.isAdmin` says whether to show the operator screen. The mock-interview language setting is not part of this object and is unchanged.

### `GET /api/settings/learning` (what Humpty learned about me)

```json
{
  "enabled": true,
  "active": true,
  "reason": "Learning from your saves, passes and votes (small adjustments, never more than 6 points).",
  "signalCount": 42,
  "usableSignals": 38,
  "minSignals": 15,
  "weight": 0.72,
  "topPositive": [{ "skill": "TypeScript", "points": 1.4 }],
  "topNegative": [{ "skill": "Java", "points": -1.1 }]
}
```

`active` false means nothing is being adjusted; show `reason` as plain text (for example "needs at least 15 saves, passes or votes", "learning is switched off", "no pattern that beats chance"). `points` are score points per skill, each within +/-2; the total effect on any job is capped at +/-6 and multiplied by `weight`. `signalCount` is everything stored, `usableSignals` is what the model can use.

### `DELETE /api/settings/learning`

Wipes every stored signal for the signed-in user. Returns `{ "ok": true, "deleted": 42 }`. Settings are kept.

Learning never leaves the server and is never shared between people. Signals are included in `GET /api/me/export` (`signals`, `settings`) and removed by `DELETE /api/me`.

## Operator settings (admin only)

Admin = the verified account whose email is `HD_ADMIN_EMAIL`, or, if that is unset, the first account ever registered. Everyone else gets 403. `GET /api/settings` returns `meta.isAdmin`.

### `GET /api/admin/settings`

```json
{
  "settings": { "enabledSources": ["remotive", "arbeitnow", "jobicy", "boards"], "scanEveryHours": 24, "demoMode": "auto", "registrationOpen": true },
  "readOnly": {
    "llm": { "mode": "auto", "provider": "none", "model": "", "available": false, "note": "...", "setBy": "environment (HD_LLM, HD_LLM_URL, HD_LLM_MODEL)" },
    "mail": { "configured": false, "delivery": "local-outbox" },
    "boards": { "total": 120, "byStatus": { "ok": 90, "pending": 25, "dead": 5 }, "truncated": true,
      "list": [{ "id": "greenhouse:gitlab", "provider": "greenhouse", "company": "GitLab", "status": "ok", "jobCount": 80, "origin": "seed", "lastOkAt": "2026-12-04T10:00:00.000Z" }] }
  },
  "appliesWhen": { "demoMode": "immediately", "registrationOpen": "immediately", "scanEveryHours": "within a minute (the scanner reads it on every tick)", "enabledSources": "on the next scan (each source is checked before it is fetched)" }
}
```

`boards.list` shows at most the first 100 boards (`truncated` tells you). The LLM and mail blocks are display-only: they are set by environment variables.

### `PATCH /api/admin/settings`

Any subset of `settings`; returns `{ "settings": { ...full object } }`.

| Key | Allowed | Default | Notes |
|---|---|---|---|
| `enabledSources` | array of `remotive`, `arbeitnow`, `jobicy`, `boards` | all four | Read before every fetch: a source left out is not requested from the next scan on, no restart. `[]` stops scanning. Roles already stored from a switched-off source stay until they close. `HD_LIVE_JOBS=off` still disables the scanner entirely. |
| `scanEveryHours` | number 0..168 (0 = off) | `HD_JOBSCAN_HOURS` (24) | Checked once a minute, so a change applies within a minute, no restart. |
| `demoMode` | `"auto"` \| `"on"` \| `"off"` | `HD_DEMO_DATA` (`auto`) | Applies immediately. |
| `registrationOpen` | boolean | `true` | When false, `POST /api/auth/signup` returns 403 `sign-ups are closed on this server`. The very first account can always be created. |

## Autopilot, in plain terms

**What it does.** Every `HD_AUTOPILOT_HOURS` (default 1; `0` disables) the server looks at each candidate who turned autopilot on and has a profile at least half complete. It re-matches against open jobs and finds matches at or above their `minFit` that it has not reported before. If there are any, and quiet hours and the digest gap allow, it writes **one** grouped notification: an entry in their in-app outbox (`GET /api/outbox`, kind `digest`), or an email if they chose the `email` channel and the server has mail. It skips jobs they already track or voted down, hides sponsorship refusals for people who need sponsorship, and honours `hideOlderThanDays`.

**What it does not do.** It never applies, requests introductions, messages employers, shares the profile, or changes anything on a person's behalf. It only tells the person. The first run after switching on is silent (it records what already exists). The notification names only title, company, place and fit label of public postings: no descriptions, pay estimates or score details.

Runs never overlap, and the server log gets one line of counts per run (no names or emails).
