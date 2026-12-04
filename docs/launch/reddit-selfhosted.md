# r/selfhosted draft

**Draft for the owner. Not posted.** Read [README.md](README.md) in this folder first. Check r/selfhosted's current rules on self-promotion, required flair and any rule about how a project was built before you post; they were not checked while writing this. If the rules say no, do not post.

Disclose that you are the author in the first line (done below).

## Title

```
I built a self-hosted, consent-first hiring app (agent for candidates, agent for employers): one Node process + SQLite
```

## Body

I'm the author. This is an open-source (MIT) hiring app I've been building, and I would like feedback from people who actually run things at home.

**What it is.** Two AI agents. Humpty interviews a candidate (text or voice) and builds a profile they can edit. Dumpty helps a hiring manager write a role brief and ranks candidates, blind by default. They only connect through an intro, and the intro is sent only after the candidate says yes, after seeing exactly what would be shared. Think of it as a small, self-hosted alternative to the closed hosted "AI recruiter" services. It is an independent project, not affiliated with any of them.

**The self-hosting part**

- One Node 24 process and one SQLite file. No Postgres, no Redis, no queue, no external service required.
- `git clone`, `npm ci`, `node scripts/humpty.mjs`. It picks a free port from 8787, keeps data in `./data` (or `HD_DATA_DIR`) and prints the URL. It binds to `127.0.0.1` by default; set `HD_HOST=0.0.0.0` behind a proxy.
- Docker: there is a Dockerfile and a compose file with a `/data` volume. The Dockerfile builds and answers `/api/health` in CI on GitHub. The compose file has not been run by me. (If you have made the GHCR package public, add the `docker run` line here; otherwise leave it out.)
- Backups: `npm run backup -w server` writes an SQLite snapshot (keeps the newest 7); `HD_BACKUP_HOURS` does it on a timer; an optional `HD_BACKUP_URL` uploads a copy off-host and restores it at boot only if the database is missing.
- No telemetry, no phone-home. The only outbound requests are the ones you enable: public job boards (Greenhouse, Lever, Ashby and others; switch off with `HD_LIVE_JOBS=off`), a model server you point it at, mail you configure, federation peers you add yourself, the optional backup URL.
- The model is your choice: a local Ollama if it answers, an OpenAI-compatible server, Claude with your own key, or no model at all (a built-in rules interviewer). The health endpoint says which one is active.
- Every setting is an environment variable. The full table is in the README.
- It has an MCP server, so an agent tool like Claude Code or Cursor can use your instance with a token you create and can revoke.

**What is not proven (please read before trying)**

- There are no real users. A new instance has no employers and no candidates until you invite people; on a fresh local install, fictional demo data fills the screens (turn it off with `HD_DEMO_DATA=off` for anything public).
- I have not run it on a real host other than one deploy of the Render free plan. The Fly, Oracle and Codespaces templates and the compose file have never been run. I do not have resource numbers (memory, CPU) and I have not load-tested it: single process, SQLite.
- Real email was only tested against local fake servers. Without mail configured, every email stays in an in-app outbox.
- It is my own security testing, not an audit: 7 findings fixed, 14 open and listed. If you expose an instance to the internet, set `HD_ADMIN_EMAIL` first (otherwise the first account is the admin), use TLS and read the notes on `HD_TRUST_PROXY`.

Repo and docs: https://github.com/vaibhav4046/humpty-dumpty (deploy notes in `docs/DEPLOY.md`, free hosting that keeps your data in `docs/FREE-HOSTING.md`).

If you try it and something does not work, I'd rather hear it here or in an issue than not at all. Questions about how it handles the data are welcome too.

## Author notes (not for posting)

- Do not claim it "runs on a Raspberry Pi" or "uses X MB of RAM": no such measurement exists.
- Do not say "production ready".
- Reply to every comment. If a commenter says "this belongs in a different sub" or similar, accept it.

## Claims check

| Claim | Evidence |
|---|---|
| Open source, MIT; independent, not affiliated | `LICENSE`; `README.md` footer |
| Humpty / Dumpty roles; blind by default; intro only after yes; shown what is shared | `docs/ARCHITECTURE.md` flows 1, 5, 6; `server/src/consent.ts`; `server/src/security.api.test.ts` |
| One Node 24 process and one SQLite file, no other services required | `docs/ARCHITECTURE.md` (stack, storage); `server/package.json` (no database or queue dependency); `package.json` (`engines.node >=24`) |
| Quick start commands; free port from 8787; `./data`; prints URL | `scripts/humpty.mjs` (reads: port search 8787 to 8806, `HD_DATA_DIR` default `./data`, prints the URL) |
| Binds to 127.0.0.1 by default; `HD_HOST=0.0.0.0` behind a proxy | `server/src/config.ts` (`HD_HOST` default `127.0.0.1`) |
| Docker image builds and answers `/api/health` in CI; compose file never run | `.github/workflows/docker.yml` (smoke test step), run 47432933030 passed on 2026-12-04; `README.md` Status table |
| Backup command keeps newest 7; `HD_BACKUP_HOURS`; `HD_BACKUP_URL` restore only if db missing | `README.md` developer commands; `server/src/config.ts`; `docs/FREE-HOSTING.md` "The problem" |
| No telemetry; listed outbound requests; `HD_LIVE_JOBS=off` | `README.md` "What it will not do" and env table; `docs/THREAT-MODEL.md` (trust boundary 3); `server/src/ingest/scan.ts`. No analytics dependency in either `package.json` |
| Model choices; health endpoint says which is active | `server/src/config.ts` (`HD_LLM`); `server/src/app.ts` (`/api/health` includes `llm`) |
| Every setting is an env var; table in README | `README.md` "Customize it" (defaults read from `server/src/config.ts`) |
| MCP server; token you create and can revoke | `docs/MCP.md` sections 1 and "Security" |
| No real users; demo data on a fresh local install; `HD_DEMO_DATA=off` | `README.md` Status table; `server/src/seed.ts`; `server/src/config.ts` |
| Only one Render free deploy; other templates never run; no load test; no resource numbers | `docs/GO-LIVE.md` section 1; `docs/DEPLOY.md` section 11; no memory or CPU measurement exists anywhere in `docs/` |
| Email only tested against local fakes; outbox otherwise | `docs/DEPLOY.md` section 11; `README.md` "Email" |
| 7 fixed, 14 open, own testing; first account is admin unless `HD_ADMIN_EMAIL`; `HD_TRUST_PROXY` | `docs/SECURITY-FINDINGS.md` (F-01 to F-07, O-01 to O-14, O-09, O-11) |
