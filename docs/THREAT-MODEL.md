# Threat model

Written 2026-12-04 from the code and from an attack pass on a local instance. Evidence and open items: [SECURITY-FINDINGS.md](SECURITY-FINDINGS.md). Reporting: [../SECURITY.md](../SECURITY.md).

This is the author's own model, not an outside review. "Tested" below means the author ran it against a local instance or a unit test. Nothing here was tested against a hosted deployment.

## 1. What is being protected

| Asset | Where it lives | Why it matters |
|---|---|---|
| Candidate profile: name, email, skills, pay expectation, dealbreakers, goals, CV-derived text | SQLite (`users`, profile tables) | Personal data. Pay and dealbreakers are never shared with employers |
| Discoverability flag and the blind card | SQLite | A candidate is hidden from employers until they opt in. Employers see "M.Q.", not a name |
| Consent state of each intro | SQLite | Contact details may leave only after the candidate says yes. Withdrawal cannot recall what was already sent |
| Employer roles, briefs, criteria, pipeline | SQLite | Business-confidential until listed |
| Passwords and sessions | `users.pw_hash` (scrypt), session tokens | Account takeover |
| Reset and confirmation links | `auth_tokens` (hashed) | One-time proof of mailbox ownership |
| Operator secrets: `HD_LLM_KEY`, `HD_SMTP_URL`, `HD_MAIL_HTTP_TOKEN`, `HD_BACKUP_TOKEN`, webhook signing secrets | environment, SQLite | Spend, mail abuse, backup overwrite |
| The SQLite file and its backups | `HD_DATA_DIR`, optional `HD_BACKUP_URL` | Everything above in one file. Session tokens are stored in it raw (open finding O-06) |
| Server's network position | the host | Can reach localhost, the LAN and cloud metadata if a fetch is not guarded |

## 2. Who might attack

- **Anonymous visitor** with only the public API.
- **Ordinary signed-in user**, as a candidate or a company, trying to reach another account's data.
- **Hostile company** that signs up to scrape candidates or spam intros.
- **Hostile candidate** that tries to read employer data or take over a company's roles.
- **Content author**: anyone whose text reaches another user's screen (a job posting on a public board, a chat line, a role title).
- **Network attacker** on the path between browser and server, when the operator did not set up TLS.
- **Curious operator or stolen backup**: someone who gets the SQLite file or the backup object.

Not modelled: a compromised host, a malicious operator, a malicious dependency (only audited, see section 5).

## 3. Trust boundaries

1. **Browser to API.** Cookie auth (`HttpOnly`, `SameSite=Lax`). Mutations must be JSON (`requireJson`), which together with SameSite is the CSRF defence. No CORS headers are sent, so other origins cannot read responses. A 1 MiB body cap applies to every `/api/*` request.
2. **API to SQLite.** Parameterised statements only. Per-owner checks in the route layer (`own(userId, roleId)` and similar).
3. **Server to the internet, user-steered.** Board detection, company claim file check, webhooks, Slack webhook, job feeds. Guarded by `isPublicHttpUrl` (DNS lookup, then a range check in `server/src/netguard.ts`) and `fetchGuarded` (redirects followed by hand, guard per hop). Webhooks use `redirect: 'manual'`.
4. **Server to the model.** The model has no tools. Its output is validated (zod and `sanitizeProfilePatch`) and a profile change is accepted only if it matches the user's own text. When the endpoint is not a private host, messages are scrubbed first (best effort).
5. **Instance to instance (federation).** New surface, owned by another contributor. Not tested here.
6. **Agent tools (MCP).** New surface, owned by another contributor. Not tested here.
7. **Operator to host.** TLS, firewall, `HD_TRUST_PROXY`, backups: the operator's job, described in [DEPLOY.md](DEPLOY.md).

## 4. Abuse cases

Each row: how it would work, what stops it today, what the author did to check, what remains.

### 4.1 Account takeover

- **Guessing a password.** Login is limited three ways: 10 wrong tries per IP and email per 15 minutes, 100 per IP, 60 per email. Passwords are hashed with scrypt at Node's default cost.
- **A stranger locking you out.** The first limiter alone let anyone lock a victim out. The other two keys and the per-IP key mean the victim, coming from another IP, still gets in. Tested live and in `server/src/account.test.ts`.
- **Reset and confirmation links.** One live token per user and kind, stored hashed, with a time limit. Forgot and resend answers are identical for known and unknown addresses (tested on a mail-on instance, including timing within noise).
- **Sign-up pre-hijack.** With mail on, an address must be confirmed before login. With mail off there is no proof of ownership, so someone can register an address they do not own (open finding O-04).
- **Stolen session.** Tokens are random and stored raw in SQLite and in backups (open finding O-06). Changing a password signs out old sessions (tested).
- **Cookie flags.** `Secure` is set only when the request is HTTPS or a trusted proxy says so.

Residual: no 2FA, in-process limits reset on restart, `HD_TRUST_PROXY=off` behind a proxy puts everyone in one per-IP bucket.

### 4.2 Claiming a company you do not own

- A claim is proved by a DNS TXT record or a file under `/.well-known/humpty-verify.txt` on the domain.
- The file check goes through the SSRF guard and ignores redirects to private addresses.
- Tested: domains such as `127.0.0.1.nip.io` and `localtest.me` made zero HTTP calls; a redirect to `169.254.169.254` was not followed.
- Residual: a lookalike domain (`acme-hire.com`) can be claimed by whoever owns it and then roles that name the company can show a "claimed" badge (O-03). The badge proves control of that domain only.

### 4.3 SSRF through board detect, claims and webhooks

- Controls: DNS lookup then range check; IPv4 and IPv6 blocklists including mapped, NAT64 and 6to4 forms; redirects checked per hop; webhook redirects disabled; unparseable addresses fail closed.
- Tested: a 16-input matrix against board detect (literal IPs, decimal IP, `[::1]`, `0.0.0.0`, rebinding-style hostnames, userinfo tricks, path tricks) with a canary listener on 127.0.0.1: nothing reached it, and the response text was the same for blocked and ordinary misses, so there is no oracle. Webhook ranges the old guard missed (`192.0.0.192`, `198.18.0.1`, `64:ff9b::7f00:1`, `::`, `168.63.129.16`) now return 400.
- Residual: DNS rebinding between the lookup and the connection (O-01).

### 4.4 Prompt injection into the brain

- The model has no tool calls, so it cannot read files, call APIs or send mail. Its only effect is the text it returns and a JSON profile patch.
- The patch is validated, and a field is accepted only if it matches the user's own message. Third-party text (job postings, other users' chat) does not enter the prompts; only the user's own text and profile do.
- This was checked by reading the code. No live injection test was run against a real model.
- Residual: when MCP, CV tailoring and federation land, that statement must be re-checked, because they may put third-party text in front of a model or give a model tools.

### 4.5 Mass scraping of candidates

- A candidate is invisible to employers unless they opt in, and an employer sees a blind card until the candidate accepts an intro.
- Any company account can read the blind cards of every discoverable candidate that matches its roles, with no per-account read cap or approval step (O-02). Blind cards carry skills, level and place, not name or email.
- Intro requests are capped at 40 per user per day (new, tested).

### 4.6 Intro spam

- An intro reaches a candidate's Humpty as a consent card; the candidate sees a pitch, never the employer's criteria. Nothing is sent to the candidate's email address on a company's behalf.
- Before the fix there was no cap: 23 of 23 intros in a burst succeeded. Now 40 per user per day, then 429.
- Residual: a company can still queue 40 cards a day at different candidates, and a hostile company can create many accounts.

### 4.7 Account and data enumeration

- Mail on: sign-up answers are identical for new and existing addresses and no cookie is set; login for a pending account looks like an unknown account; forgot and resend answers are identical. Tested on a live mail-on instance.
- Mail off: sign-up returns 409 for an existing address, which is an oracle (O-04). Without mail there is no way to hide it without breaking sign-up.
- IDs in URLs are random; ownership is checked on every role, intro and webhook route (see the findings doc for the list tested).

### 4.8 Cross-account access (IDOR)

- About 30 role endpoints, intro decide and revoke, webhook delete, and role-type guards (candidate to a company route, company to a candidate route) were tested with a second account. One real bug: `POST /api/dumpty/roles/:id/digest` did not check ownership and sent another company's candidate summaries to the caller. Fixed and tested.

### 4.9 Script injection (XSS)

- The web app renders everything through React's escaping and has no `dangerouslySetInnerHTML`. Links go through `safeHttpUrl`.
- Tested in a real browser: an `<img onerror>` payload in a role title, company, chat message, brief, pitch and candidate headline rendered as text and did not run, on the company dashboard, role workspace with chat, candidates tab and candidate home. Not every screen was checked.
- Residual: no Content-Security-Policy header (O-05), so any future injection would not be contained. The voice features need the browser to load model files, which is why a CSP needs an owner decision.

### 4.10 Resource exhaustion

- Body cap 1 MiB on `/api/*` (new). The rate-limit table is capped at 100,000 keys with a sweep (new, tested).
- Residual: single process, no load test, in-memory limits.

## 5. Supply chain

- `npm audit --omit=dev` for the server: 0 vulnerabilities on 2026-12-04. For the whole repository: 4 high findings, all in the web workspace through `kokoro-js`, `onnxruntime-node` and `tar` (O-12).
- `.github/workflows/security.yml` runs the audit, gitleaks and CodeQL on push, pull request and weekly. It has never run on GitHub.

## 6. Surfaces to test again as they land

| Surface | Why it needs a fresh look |
|---|---|
| MCP server and per-user tokens | New way to call every consent-bound action. Token scope, rate limits, same ownership checks, prompt injection through tool results |
| Federation | Accepts data from other instances. Signature checks, SSRF on peer URLs, poisoned records |
| Voice | Loads model weights and uses the microphone. CSP, third-party model hosts |
| CV tailoring, job fetch, fit and PDF | Third-party text meets a model or a PDF renderer |
| Real mail, hosted models | Never tried; links and scrubbing are only tested against fakes |
