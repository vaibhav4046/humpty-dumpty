# Security policy

Humpty & Dumpty is a small open-source project run by one maintainer. It handles sign-in, personal profiles and hiring data, so security reports are welcome and taken seriously. There is no bug bounty and no service-level promise: replies and fixes are best effort.

## How to report a problem

Use GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. That opens a private thread with the maintainer. (The maintainer has to switch this feature on in the repository settings. If the button is missing, open an ordinary issue that says only "security contact please" and do not put details in it.)

Please do not post exploit details in a public issue, pull request or discussion before a fix exists.

A good report has: what you did, what you expected, what happened, the version or commit, and whether you need a special setup (mail on, `HD_TRUST_PROXY=on`, a hosted model). A short script or curl lines are ideal.

## What is in scope

- This repository's server (`server/`) and web app (`web/`) at the latest commit on `main`.
- Authentication, sessions, password reset and email confirmation.
- Access control between accounts: one candidate or company reading or changing another's data, intros, roles or webhooks.
- The consent rules: anything that shows a candidate's name, email or private fields before they say yes.
- Server-side request forgery through the features that fetch URLs (board detection, company claim checks, webhooks, job feeds).
- Injection: stored or reflected script in the web app, SQL injection, prompt injection that changes what the server does.
- Denial of service that a signed-out or ordinary signed-in user can cause cheaply (for example unbounded memory or storage growth).
- The deploy files in this repository (`Dockerfile`, `docker-compose.yml`, `.github/workflows/`, `deploy/`), if they weaken a default.

## What is out of scope

- A host you run badly: no TLS, a public instance with `HD_DEMO_DATA=on`, `HD_TRUST_PROXY=on` without a proxy that overwrites `X-Forwarded-For`, a leaked `HD_*` secret.
- Findings that need a stolen session cookie, malware on the user's machine, or physical access.
- Missing hardening that is already listed as open in [docs/SECURITY-FINDINGS.md](docs/SECURITY-FINDINGS.md). A new way to exploit one of them is still welcome.
- Volumetric flooding of a single small instance, and the in-process rate limits resetting on restart (known, listed).
- Third-party services (Ollama, hosted model providers, mail providers, Cloudflare, Render) and the public job boards the server reads.
- Social engineering of the maintainer or of users.
- Automated scanner output with no demonstrated impact.

## What to expect

- Best effort acknowledgement, usually within a week or two. No guaranteed timeline.
- Fixes land on `main` with a test where one makes sense. A note goes in [docs/SECURITY-FINDINGS.md](docs/SECURITY-FINDINGS.md).
- Credit in that note if you want it.
- Only the latest commit on `main` is supported. There are no versioned releases to backport to.

## What has been checked so far

The maintainer attacked a local instance and wrote down what was found, fixed and left open: [docs/SECURITY-FINDINGS.md](docs/SECURITY-FINDINGS.md). The assets, trust boundaries and abuse cases are in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md). This is the author's own testing, not an outside audit. CI runs a dependency audit, a secret scan and CodeQL (`.github/workflows/security.yml`).
