# Security findings

Attack pass run on 2026-12-04 by the author against their own local instances (a mail-off one and a mail-on one with a dead SMTP address, both with the demo data, ports in the 441xx range) using curl-style scripts, plus a real browser for the XSS checks. Model and design: [THREAT-MODEL.md](THREAT-MODEL.md). Reporting: [../SECURITY.md](../SECURITY.md).

This is the author's own testing, not an outside audit. It covers the code as it stood in the repository that day. The MCP, voice, federation and candidate-tool work that other contributors were writing at the same time was not tested.

## 1. Fixed in this pass

Each fix has a test. The evidence column is what was seen live before the fix.

| ID | Finding | Evidence before the fix | Fix | Test |
|---|---|---|---|---|
| F-01 | **IDOR: digest on someone else's role.** `POST /api/dumpty/roles/:id/digest` did not check that the caller owns the role | A second company got `{"sent":3}`, candidate summaries appeared in its outbox, and the first company's digest bookkeeping changed | The route goes through the same `own(userId, roleId)` check as the other role routes and returns 404 | `server/src/security.api.test.ts` |
| F-02 | **Webhook URL guard missed address ranges.** The private-address check did not cover several reserved ranges and some IPv6 spellings | `http://192.0.0.192/`, `http://198.18.0.1/`, `http://[64:ff9b::7f00:1]/` and `http://[::]/` were accepted. By reading the old code, `::ffff:7f00:1` came back public from DNS answers | New `server/src/netguard.ts`: full IPv4 blocklist (0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0.0/24, 192.0.2/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, 224/4, 240/4, 168.63.129.16), IPv6 parsing of every notation including mapped, NAT64, 6to4, unique-local, link-local, site-local and multicast, and fail-closed on anything it cannot parse. Brackets are stripped before the lookup | `server/src/netguard.test.ts`; live: all five URLs now return 400 |
| F-03 | **Webhook delivery followed redirects**, so a public URL could bounce the server to an internal one after the check | Found by reading the code | Both webhook `fetch` calls (user webhooks and the Slack one) use `redirect: 'manual'` | `netguard.test.ts` (stubbed fetch, private hook skipped) |
| F-04 | **Login lockout as a denial of service, and no per-IP limit.** The only login limit was per IP plus email | Ten wrong guesses from another client made the right password return 429. Forty different emails from one client were all answered 401 with no limit | Three keys: 10 per IP and email per 15 min, 100 per IP, 60 per email. Answer "too many attempts, wait 15 minutes" | `server/src/account.test.ts` (a victim from another IP still logs in; 100 distinct emails from one IP then gets 429); live: same-IP lockout still works |
| F-05 | **Unbounded rate-limit table.** Keys are attacker-chosen (an email, an IP), so the in-memory map grew without limit | Found by reading the code | Sweep of expired entries from 10,000 keys, hard cap of 100,000 (oldest dropped), and the next sweep is scheduled so a flood costs O(1) per call | `account.test.ts` (130,000 keys leave at most 110,000; limiting still works afterwards) |
| F-06 | **No request body cap.** A JSON body was read in full | A 20 MB body was accepted and parsed | `hono/body-limit` at 1 MiB on `/api/*`, before the JSON check; 413 "request body too large" | `account.test.ts`; live: a 2 MB body gets 413 (or a connection reset) |
| F-07 | **No cap on intro requests.** One company could queue unlimited consent cards | 23 of 23 intros in a burst succeeded | 40 per user per 24 hours, then 429 | `security.api.test.ts` |

### Second pass (2026-12-04, later the same day)

These were open findings O-01 to O-08 and O-11, fixed or reduced. Tests are in `server/src/hardening.test.ts` unless named otherwise. Verified live on a production-mode server (`NODE_ENV=production`, `HD_TRUST_PROXY=on`) behind a small reverse proxy that rewrites `Host`, and in a real browser for the headers.

| ID | Finding | Fix | Test |
|---|---|---|---|
| O-06 | **Session tokens stored raw.** A database copy or backup held cookie values | The sessions table stores `h:` plus the sha-256 of the token. Rows written by older versions are hashed in place at boot (`migrateSessions`), so nobody is signed out; it is idempotent (the `h:` marker tells hashed from raw). Reset and verify tokens, access tokens and invites were already hashes. Live: the table held `h:fe5a22...` while the cookie held a different value | `O-06: the session table holds a hash...`, `O-06: sessions written by the old code...`, `O-06: reset and verify tokens...` |
| O-07 | **scrypt at Node defaults (N=2^14)** | New hashes are `scrypt$17$8$1$<hex>`: N=2^17, r=8, p=1 (the OWASP figure). Measured on this machine (12 cores): 2^16 about 110 ms, 2^17 about 225 ms, 2^18 about 500 ms, so 2^17. Live login: 0.22 s. The parameters are stored with the hash and range-checked, so a planted hash cannot ask for gigabytes. Old hashes still verify and are re-hashed at the next correct login. Override with `HD_SCRYPT_LOG2N`. `node --test` children use 14 so the suite stays fast | `O-07: password hashes carry their parameters...`, `O-07: a legacy hash...`, `O-07: a stored hash with absurd parameters...` |
| O-08 | **CSRF: an empty POST with no content type passed** | In `requireJson` (`auth.ts`): a request the browser marks cross-site (`Sec-Fetch-Site: cross-site` or `same-site`, or an `Origin` that is not this server) is refused with 403 on POST, PUT, PATCH and DELETE, JSON or not. A body-less request with no content type must carry positive same-origin evidence or it gets 415. Same-origin means `Sec-Fetch-Site: same-origin` or `none`, or an `Origin` equal to the `Host` header, `HD_PUBLIC_URL`, `X-Forwarded-Host` (only with `HD_TRUST_PROXY=on`) or, outside production, localhost. It works behind proxies that rewrite `Host` (Vite dev proxy, Render, Fly). `/api/mcp` (bearer token) and `/api/federation/inbox` (signed message) do not use cookies and are exempt from the cross-site rule. The MCP loopback always sends JSON | `O-08: an empty POST...`, `O-08: a cross-site Origin...`, `O-08: the same-origin check follows the Host header...`, `O-08: behind a proxy that rewrites Host...`, `O-08: routes that authenticate without a cookie are exempt`. Live: 415 for a bare POST, 403 for `Origin: https://evil.example`, 200 for `Sec-Fetch-Site: same-origin`, and signup, login and a password change through the Host-rewriting proxy |
| O-05 | **No Content-Security-Policy** | CSP on every response (workers take theirs from their own response): `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `style-src 'self'`, `img-src 'self' data:`, `font-src 'self'`, `connect-src 'self'` plus `huggingface.co`, `*.huggingface.co`, `hf.co`, `*.hf.co` (model downloads), `media-src 'self' blob:`, `worker-src 'self' blob:`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`. Also `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Resource-Policy: same-origin`. COEP is deliberately not set (it would block the Hugging Face downloads). `HD_CSP=report-only` or `off` for debugging. Checked in a browser on `/`, `/jobs`, `/login` and `/humpty`: renders fully with no violations, and a deliberate inline script was blocked | `O-05: a strict Content-Security-Policy...`, `O-05: HD_CSP=report-only...` |
| O-01 | **DNS rebinding** | `guardedFetch` (`netguard.ts`) is `fetch` for URLs a person chose. Its socket `lookup` checks every resolved address with the same guard at connect time, so the address checked is the address connected to and there is no second resolution to swap. It also refuses literal private IPs, does not follow redirects unless asked, and re-checks each hop. Used by user webhooks, the Slack hook, federation peers, and the company-domain, board-detect and job-link checks (`guardedHttp`) | `netguard.test.ts`: `guardedLookup judges every resolution...`, `rebinding: the early URL check sees a public address...`, `guardedFetch: literal private IPs are refused...` (a resolver that flips from public to loopback; the local server is never hit; removing the check makes two of them fail) |
| O-02 | **Unlimited blind-card reads by any company account** | Product decision: a company account reads at most `HD_CARD_READS_PER_DAY` (default 200) distinct real candidates per rolling 24 hours, across `GET /api/dumpty/roles/:id/candidates` and `/shortlist` (so MCP too). Cards already read stay readable; new ones beyond the cap are withheld and the answer carries `capped: true, hiddenByCap: n`; if nothing can be shown the answer is 429. Fictional demo candidates do not count. Every batch of newly read cards is written to the audit log as `cards.viewed` (candidate ids and counts only) | `O-02: a company account sees at most N...`, `O-02: 429 when the allowance is used up...`, `O-02: cards read are written to the audit log...` |
| O-03 | **Lookalike-domain claim** | Not blocked, as decided. When a claim verifies, `domainMatch` (the domain looks like the company name or board token) is stored and returned as `domainMatch: boolean` on company views and on the public job JSON, next to `claimed`. The UI should say "domain verified: acme-hire.com" when it is false | `O-03: a verified claim carries domainMatch...` |
| O-04 | **Mail-off sign-up oracle** | Reduced, not removed. On a mail-less instance the "address taken" 409 is limited to 5 per IP per hour, then 429, so it cannot be used to test a list of addresses; a first-time local user never sees it. The oracle itself stays (section 2). There is no `HD_SIGNUP_OPEN` variable: the operator switch is the "registration open" instance setting in the admin screen | `O-04: on a mail-less instance...` |
| O-11 | **First account is admin when `HD_ADMIN_EMAIL` is unset** | `GET /api/health` reports `adminConfigured`, and a production instance with a public `HD_PUBLIC_URL` and no admin logs a `WARNING` at boot (seen live). The rule itself is unchanged (section 2) | `O-11: /api/health says whether an admin is configured...` |

`GET /api/health` also reports `backup: { enabled, lastAt, lastOk, remote }` for the admin screen (test: `/api/health reports the backup state`).

Existing tests touched: the request helper in `mcp/mcp.test.ts`, `settings.test.ts` and `switch.test.ts` now sends `Sec-Fetch-Site: same-origin` on body-less requests, as a browser does; `ingest-compliance.test.ts` lists `domainMatch` among the public job fields; the `fireWebhooks` test in `netguard.test.ts` injects the sender instead of stubbing global `fetch`.

Related small changes in the same pass: signed-out `POST /api/auth/resend-verification` (limited per IP and per address, same answer whether or not the address exists, mail-on only), and `extractYears` reading "one year", "a year" and "two years". Both have tests.

### Third pass (2026-12-05)

A review of the code added that day (own model keys, bearer tokens on the REST API, more MCP tools, the employer pipeline, CV upload, autopilot actions). No critical or high findings; these six survived an attempt to refute each one and are fixed. Tests are in `server/src/round3-security.test.ts`.

| ID | Finding | Fix | Test |
|---|---|---|---|
| T-01 | **A read-only access token could download the full personal export** (`/api/me/export`, `/api/me/decisions/export`) | Both added to the routes tokens are refused on; only the signed-in person can export | `access tokens cannot download the personal data export` |
| T-02 | **Webhook amplification.** No cap on hooks per account, every event goes to every hook with 3 retries, and the delivery log grew without limit | At most 5 hooks per account, 10 created per hour, the log keeps the newest 200 deliveries per account | `an account can hold at most MAX_WEBHOOKS_PER_USER webhooks` |
| T-03 | **`HD_ALLOW_PRIVATE_LLM=on` opened every address,** including link-local and cloud metadata (169.254.169.254, fd00:ec2::254) | Those stay blocked even when private model servers are allowed (`isLinkLocalOrMetadata` in `netguard.ts`) | `link-local and cloud metadata addresses stay blocked` |
| T-04 | **A person's model key could be sent over plain http** | Base URLs must be https unless the operator allows private model servers | `a model base URL must be https` |
| T-05 | **Account deletion left the pipeline history and webhook delivery log** (which held an employer's private stage notes) | `eraseUser` deletes both | `erasing a person removes their pipeline history` |
| T-06 | **`HD_SECRET_KEY` was parsed leniently** (any string decoding to 32 bytes, all zeros accepted) | Strict base64 of 32 bytes, not all zero | `HD_SECRET_KEY must be strict base64` |

Bugs found the same day and fixed with regression tests (not security): a candidate who declined could be moved to hired (409 now), an employer could pass while an intro was pending and the candidate could still accept (now withdrawn), the daily digest re-suggested jobs the candidate voted down, a tailored CV could repeat a generated summary as fact, "90000-120000 GBP" read as 120000-120000, and a one-line pasted job description became the role title.

Known limit: on Windows the `secret.key` file mode (0600) is not enforced; the file gets the data folder's permissions.

## 2. Open findings

Not fixed, or only reduced. Ordered roughly by how much they matter for a public instance. O-01, O-05, O-06, O-07 and O-08 are fixed (section 1, second pass) and their numbers are not reused.

| ID | Finding | Why it was left | Suggested next step |
|---|---|---|---|
| O-02 | **Residual after the read cap.** Opening a company account is still free, so the cap is per account: many accounts multiply it. Cards carry skills, level and place, not name or email | Product decision: how easy should a company account be to open? | Hold new company accounts until the operator or a verified claim approves them, or cap per IP and day as well |
| O-03 | **Lookalike-domain claim is flagged, not blocked.** `domainMatch` is a name heuristic: a domain that starts like the company name still matches (`acme-hire.com` for "Acme Hiring"). Nothing in the web app has to show it yet | The badge proves control of a domain, not that it is the real company | Show "domain verified: <domain>" next to the badge, and use `domainMatch: false` as a warning |
| O-04 | **Mail-off sign-up.** The 409 for an existing address is still an enumeration oracle (now limited to 5 per IP per hour), and without mail nobody proves they own the address (pre-hijacking) | Cannot be hidden without breaking sign-up on an instance with no mail | Treat mail-less instances as private or demo. A public instance should run with mail on |
| O-09 | **`HD_TRUST_PROXY=off` behind a reverse proxy** puts every user in one IP bucket, so the new per-IP login limit then applies to everyone together. With it `on`, the proxy must overwrite `X-Forwarded-For` or a client can forge its address | Operator configuration | Documented in [DEPLOY.md](DEPLOY.md); keep it `on` only behind your own proxy |
| O-10 | **The `Secure` cookie flag** is set only if the request is HTTPS or a trusted proxy says so | Correct for plain-http local use | Operators on a public host should use TLS and `HD_TRUST_PROXY=on` |
| O-11 | **The first account is the admin** if `HD_ADMIN_EMAIL` is unset | A boot warning and `adminConfigured: false` in `/api/health` now flag it on a public production instance, but it is still allowed because it is convenient for a local trial | Always set `HD_ADMIN_EMAIL` on a public instance |
| O-12 | **Dependency audit.** The server's production dependencies show 0 vulnerabilities. The whole repository shows 4 high findings, all in the web workspace through `kokoro-js`, `onnxruntime-node` and `tar` | Not changed: the dependency files belong to other work in progress | Watch for an upstream bump. The CI job fails on server findings and only reports on the web ones |
| O-13 | **Rate limits are in-process** and reset when the server restarts, and they are per process | Single-process design | Fine for one small instance; a shared store is needed if it ever runs as several processes |
| O-14 | **No two-factor sign-in** and no sign-in notification | Out of scope for this pass | Later |
| O-15 | **New: voice under the CSP was not exercised.** The page loads with no violations, but starting the microphone, the on-device speech models and the voice playback was not run (no audio during testing). The policy allows blob workers, `wasm-unsafe-eval` and the Hugging Face hosts by reading the voice code | Needs a person to listen | If voice breaks, run with `HD_CSP=report-only`, read the console, and tell the CSP owner which directive blocked it |
| O-16 | **New: other outbound calls are not pinned.** `guardedFetch` covers URLs a person types. The LLM, embedding, mail, backup and live job-board calls go to hosts the operator or the code chose, and use plain `fetch` | Not user-controlled; the operator sets those URLs | Route them through `guardedFetch` too if an instance ever lets users supply those hosts |
| O-17 | **New: backups still hold the data.** Sessions are now hashes, but a backup file still contains password hashes (scrypt), personal data and the federation private key | Needed for the backup to be useful | Encrypt backups at rest on the storage side; the off-host copy is only as private as its bucket |

## 3. Checked and found fine

| Check | Result |
|---|---|
| About 30 role endpoints called by a second company | all 404 |
| Candidate account on company routes, company account on candidate routes | 403 |
| Signed-out calls to protected routes | 401 |
| Non-admin on admin routes | 403 |
| Another user deciding on or revoking someone else's intro | 404 "intro not found" |
| Deleting someone else's webhook | no-op |
| CORS | no `Access-Control-Allow-Origin` anywhere; `OPTIONS` gets 404 |
| Non-JSON content types on writes | 415 |
| JSON write with an `Origin` header from elsewhere | accepted at the time (SameSite=Lax only); now 403, see O-08 in section 1 |
| Session cookie | `HttpOnly; SameSite=Lax` |
| Static path traversal | returns the app's index page, same body, no file read |
| Board detect SSRF, 16 inputs (`127.0.0.1`, a canary URL on localhost, `localhost`, `169.254.169.254`, `[::1]`, `[::ffff:7f00:1]`, `0.0.0.0`, `2130706433`, `localtest.me`, `127.0.0.1.nip.io`, userinfo tricks, `10.0.0.1`, `192.0.0.192`, `198.18.0.1`, path tricks) | nothing reached the local canary listener; the answer text is the same for blocked and ordinary misses |
| Company claim check with `127.0.0.1.nip.io` and `localtest.me` | zero HTTP calls |
| Company claim check where the domain redirects to `169.254.169.254` | the redirect was not followed (one request in total) |
| Company domains such as `127.0.0.1`, `localhost`, `10.0.0.1`, `[::1]`, `evil.com/../x`, `evil.com:8080`, `user@evil.com` | rejected, no company row created |
| Mail-on enumeration: sign-up for new, duplicate and other addresses | identical answers, no cookie |
| Mail-on: login for a pending account vs an unknown one | indistinguishable |
| Mail-on: forgot and resend, known vs unknown | identical; response times about equal |
| XSS payload `<img src=x onerror=...>` in role title, company, chat, brief, pitch, candidate headline | rendered as text in a real browser, did not run (company dashboard, role workspace with chat, candidates tab, candidate home) |
| SQL-looking query strings | 400 or 200 with no error text |
| Prompt injection | by reading the code only: no model tool calls, output validated, third-party text not in prompts |

## 4. What was not tested

- Real mail delivery, a real hosted model, a real Cloudflare or Render deployment, Docker and the publish workflow.
- MCP, federation, voice, CV tailoring, job fetch, fit score and PDF: written by other contributors during the same hours, and not in the code that was tested. See the table of surfaces in [THREAT-MODEL.md](THREAT-MODEL.md).
- Every web screen for XSS. Only the four listed were checked in a browser.
- Prompt injection against a live model.
- Timing attacks beyond a coarse average of a few requests.
- Behaviour behind a real reverse proxy, with TLS.
- Load and denial of service beyond the two caps above.
- The CI security workflow (`audit`, `gitleaks`, `CodeQL`): written, never run on GitHub.
