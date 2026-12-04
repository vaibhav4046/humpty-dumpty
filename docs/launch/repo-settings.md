# GitHub repository settings and metadata (guidance)

Written 2026-12-04. `package.json` is deliberately not edited by the launch work: it is `"private": true` with a short description and no keywords, and nothing is published to npm. If you later publish a package, set `keywords`, `homepage`, `repository`, `bugs` and `author` there too, and remove `private`. Until then, the GitHub settings below are what searchers and directories see.

## Already set (by the lead, via `gh repo edit`, on 2026-12-04)

| Setting | Value |
|---|---|
| Description | Self-hosted, open-source hiring network: an AI agent for candidates (Humpty) and one for employers (Dumpty). Intros only with the candidate's consent. MCP server, one Node process + SQLite. MIT. |
| Topics | `mcp`, `ai-agents`, `recruiting`, `hiring`, `self-hosted`, `open-source`, `job-search`, `voice`, `sqlite`, `typescript` |

The description does not name another company on purpose. It states only what the repository does.

Note on the `voice` topic: voice is built but was never run with a real microphone (`docs/VOICE.md`). The topic is accurate as "has voice code"; do not let a post imply more.

## For you to decide

| Setting | Suggestion | Why |
|---|---|---|
| Homepage URL | Leave empty for now. Set it to the demo video, or to a hosted instance if you ever run one | There is no hosted demo, and a homepage that points back at the repo adds nothing |
| Social preview image | Upload a 1280 by 640 image (the pixel-world art works) under Settings, General | Shown on every link share. `web/public/og.png` exists in the repo; check its size and content before using it |
| Package visibility | Make the `ghcr.io/vaibhav4046/humpty-dumpty` package public (profile, Packages, package settings) | It was private on 2026-12-04, so `docker pull` fails for strangers |
| Release | Cut a `v0.1.0` tag and a GitHub release with honest notes (what is built, what is not) once the checklist in [README.md](README.md) is done | The Docker workflow also tags images on `v*` tags. SECURITY.md says there are no versioned releases yet, so update it if you create one |
| Issues | Keep on (it is). Add labels `good first issue`, `help wanted`, `bug`, `enhancement` | The issue forms use `bug` and `enhancement` |
| Discussions | Optional. If you enable it, you must read it as often as issues | An empty or ignored Discussions tab looks worse than none |
| Private vulnerability reporting | Already on (checked 2026-12-04) | Linked from `SECURITY.md`, the issue template chooser and `CODE_OF_CONDUCT.md` |
| Branch protection on `main` | Consider requiring the `ci` check before merge once outside pull requests start | Not changed here |
| Sponsor button | `.github/FUNDING.yml` is intentionally not included | Your decision |
| Code scanning | CodeQL default setup is on and passing; keep it | Mentioned in `.github/workflows/security.yml` |

## Keywords people search for (for the README and any directory listing)

`self-hosted recruiting`, `open source ATS`, `AI recruiter`, `hiring agent`, `candidate agent`, `MCP server`, `job search agent`, `consent-first`, `blind hiring`, `local LLM`, `Ollama`. Use them only where they are true: for example, "open source ATS" is a stretch (there is no inbound ATS integration, and the project is not an applicant-tracking system in the usual sense; see `docs/ARCHITECTURE.md`, integrations), so it is left out of the topics.

## Claims check

| Claim | Evidence |
|---|---|
| `package.json` is private with no keywords and nothing is published to npm | `package.json`; `README.md` Quick start ("The package is not published to npm") |
| Description and topics set | `gh repo view vaibhav4046/humpty-dumpty --json description,repositoryTopics` on 2026-12-04 |
| Docker package private | Anonymous token request to `ghcr.io` returned 403 for the package and 200 for a known public image on 2026-12-04; the workflow run 47432933030 did push a digest |
| Private vulnerability reporting on | `gh api repos/vaibhav4046/humpty-dumpty/private-vulnerability-reporting` returned `{"enabled":true}` on 2026-12-04 |
| CodeQL default setup passing | `gh run list`, "CodeQL" run `success` on 2026-12-04 |
| `web/public/og.png` exists | `web/public/` listing |
| No inbound ATS integration | `docs/ARCHITECTURE.md` domain flow 10 ("There is no inbound ATS write endpoint") |
