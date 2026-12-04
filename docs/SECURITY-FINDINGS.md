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

Related small changes in the same pass: signed-out `POST /api/auth/resend-verification` (limited per IP and per address, same answer whether or not the address exists, mail-on only), and `extractYears` reading "one year", "a year" and "two years". Both have tests.

## 2. Open findings

Not fixed. Ordered roughly by how much they matter for a public instance.

| ID | Finding | Why it was left | Suggested next step |
|---|---|---|---|
| O-01 | **DNS rebinding.** The guard resolves a hostname, checks the address, then the HTTP client resolves it again. A hostile DNS server can answer differently the second time | Fixing it needs a custom connector that pins the checked address. Not a small change | Connect to the checked IP with the original `Host` and SNI, or run the fetch in an egress-restricted container |
| O-02 | **Any company account can read the blind card of every discoverable candidate** that matches one of its roles. There is no per-account read cap and no approval step | It is a product decision: how easy should it be to open a company account? Cards carry skills, level and place, not name or email | Rate-limit shortlist reads per account, or hold new company accounts until the operator or a verified claim approves them |
| O-03 | **Lookalike-domain claim.** Someone who owns `acme-hire.com` can claim it and get a "claimed" badge on roles that name the company | The badge proves control of that domain, not that it is the real company | Say "domain verified: acme-hire.com" in the UI and do not merge claims by company name |
| O-04 | **Mail-off sign-up.** The server returns 409 for an existing address (an enumeration oracle), and without mail nobody proves they own the address (pre-hijacking) | Cannot be hidden without breaking sign-up on an instance with no mail | Treat mail-less instances as private or demo. Document it. A public instance should run with mail on |
| O-05 | **No Content-Security-Policy header.** Nothing contains an injection if one is ever found | Voice (model files, WASM, a hosted model host) needs a policy decided with the voice owner | Add a CSP after the voice work lands, starting in report-only mode |
| O-06 | **Session tokens are stored raw in SQLite**, and so in every backup, including the optional off-host one | Changing it logs everyone out and touches the auth layer | Store a hash of the token, as reset and confirmation tokens already do |
| O-07 | **scrypt uses Node's defaults** (N=16384) | Works, but below current guidance for new systems | Raise the cost and re-hash on login |
| O-08 | **An empty-body POST with no content type passes `requireJson`.** Non-JSON bodies get 415, but a POST with no body is let through | The CSRF defence for such requests is SameSite=Lax only. No state-changing route was found that does something harmful with an empty body | Require the JSON content type on every non-GET request, with no empty-body exception |
| O-09 | **`HD_TRUST_PROXY=off` behind a reverse proxy** puts every user in one IP bucket, so the new per-IP login limit then applies to everyone together. With it `on`, the proxy must overwrite `X-Forwarded-For` or a client can forge its address | Operator configuration | Documented in [DEPLOY.md](DEPLOY.md); keep it `on` only behind your own proxy |
| O-10 | **The `Secure` cookie flag** is set only if the request is HTTPS or a trusted proxy says so | Correct for plain-http local use | Operators on a public host should use TLS and `HD_TRUST_PROXY=on` |
| O-11 | **The first account is the admin** if `HD_ADMIN_EMAIL` is unset | Convenient for a local trial | Always set `HD_ADMIN_EMAIL` on a public instance |
| O-12 | **Dependency audit.** The server's production dependencies show 0 vulnerabilities. The whole repository shows 4 high findings, all in the web workspace through `kokoro-js`, `onnxruntime-node` and `tar` | Not changed: the dependency files belong to other work in progress | Watch for an upstream bump. The CI job fails on server findings and only reports on the web ones |
| O-13 | **Rate limits are in-process** and reset when the server restarts, and they are per process | Single-process design | Fine for one small instance; a shared store is needed if it ever runs as several processes |
| O-14 | **No two-factor sign-in** and no sign-in notification | Out of scope for this pass | Later |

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
| JSON write with an `Origin` header from elsewhere | accepted; the defence is SameSite=Lax (see O-08) |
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
