# Changelog

## Unreleased

### Security
Details, tests and the live evidence are in [docs/SECURITY-FINDINGS.md](docs/SECURITY-FINDINGS.md) (second pass).

- Session tokens are stored as sha-256 hashes. Existing sessions are migrated in place at boot, nobody is signed out. (O-06)
- Passwords use scrypt N=2^17 with the parameters stored in the hash. Old hashes still work and are upgraded at the next login. `HD_SCRYPT_LOG2N` overrides the cost. (O-07)
- State-changing `/api` requests marked cross-site by the browser get 403; a body-less POST with no content type needs same-origin evidence. Works behind proxies that rewrite `Host`. `/api/mcp` and the federation inbox are exempt. (O-08)
- Content-Security-Policy, Cross-Origin-Opener-Policy and Cross-Origin-Resource-Policy on every response. `HD_CSP=report-only|off` to debug. (O-05)
- Webhooks, federation peers and company/board/job-link checks connect through `guardedFetch`, which checks every resolved address at connect time (DNS rebinding). (O-01)
- A company account can read at most `HD_CARD_READS_PER_DAY` (default 200) distinct candidate cards per 24 hours; reads are audit-logged as `cards.viewed`. (O-02)
- Company views and public job JSON carry `domainMatch` next to `claimed`. (O-03)
- Mail-less sign-up: "address taken" answers are limited to 5 per IP per hour. (O-04)
- `GET /api/health` reports `adminConfigured` and `backup`; a public production instance without `HD_ADMIN_EMAIL` logs a warning at boot. (O-11)
