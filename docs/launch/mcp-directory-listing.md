# MCP directory listing (draft)

**Draft for the owner. Nothing has been submitted anywhere.** Read [README.md](README.md) in this folder first. Each directory or registry has its own submission process and its own required fields; copy from this page into theirs, and follow their rules. I did not check any registry's current requirements.

Important: this server has **no hosted endpoint**. It is self-hosted, so the listing must say "you run it yourself", and a directory that only lists hosted remote servers may not take it. Do not invent a hosted URL.

## Listing fields

| Field | Value |
|---|---|
| Name | `humpty-dumpty` (server name in `initialize`: `humpty-dumpty`, version `0.1.0`) |
| Display title | Humpty & Dumpty: hiring agents for candidates and employers |
| Short description (160 characters) | Self-hosted, consent-first hiring MCP server: candidates search and match jobs; employers write briefs and request intros. Nothing contacts anyone without a yes |
| Repository | https://github.com/vaibhav4046/humpty-dumpty |
| Licence | MIT |
| Language / runtime | TypeScript on Node 24 (built on the official `@modelcontextprotocol/sdk`) |
| Transport | Streamable HTTP (stateless, JSON responses) at `<your instance>/api/mcp`; and a stdio relay (`server/src/mcp-stdio.ts`) that forwards to that URL |
| Auth | Bearer token (`hdp_...`), created by the signed-in user in the app (Account, Connect an AI tool). Shown once, stored as sha-256 only, optional expiry, revocable, at most 10 live per account |
| Hosted endpoint | None. Run your own instance (`node scripts/humpty.mjs`) |
| Package on npm / PyPI | None. The package is not published |
| Category suggestions | Recruiting and hiring; Jobs; Productivity |
| Maturity | Early. 28 tools and 2 workflow prompts. Tested with the official SDK client over HTTP and stdio; the setup snippets for Claude Code, Claude Desktop and Cursor follow their docs but those apps were not driven (`docs/MCP.md`) |
| Docs | https://github.com/vaibhav4046/humpty-dumpty/blob/main/docs/MCP.md |

## Long description

Humpty & Dumpty is an open-source, self-hosted hiring network with an AI agent on each side. This MCP server lets an agent tool act for one signed-in person, a candidate or an employer, and only as that person could in the web app: every tool calls one of the app's own routes as the token's owner, so the same validation, role checks, blind-first rule and consent rules apply.

No tool contacts anyone. Introductions are requests that the candidate must accept before any name or contact detail is shared. The two tools with an outward effect (`answer_intro`, `request_intro`) refuse unless `userHasConfirmed` is `true`, and tell the model to pass it only after the person said yes. That is a guard against accidents, not a lock; the consent model itself is what protects the candidate. Candidates are invisible to employers until they opt in, and there is no MCP tool for that switch.

Tool results carry both `structuredContent` and a text copy. Which tools you see depends on the account type: a candidate token does not list the employer tools.

## Tools

### Candidate (role: candidate)

| Tool | Hint | What it does |
|---|---|---|
| `search_jobs` | read-only | Search open jobs ranked for your profile; filters for keywords, location, remote, pay, seniority, sort. Returns fit, reasons, gaps, pay, visa signal |
| `get_job` | read-only | One job in full with your fit; the apply link is the original posting |
| `explain_match` | read-only | Why a job fits or not: score breakdown, reasons, gaps |
| `get_profile` | read-only | Your profile, completeness, what is missing, whether employers can discover you |
| `update_profile` | writes | Edit the profile with the same rules as the web editor |
| `list_tracker` | read-only | Jobs you track, with status and notes |
| `add_to_tracker` | writes | Save a job or change its status or note. Records only what you say; never applies |
| `list_intros` | read-only | Introduction requests with pay, fit, the employer's pitch and exactly what would be shared |
| `answer_intro` | acts, destructive | Accept or decline a pending intro. Accepting shares name, email and skills summary and cannot be undone. Needs `userHasConfirmed: true` |
| `remove_from_tracker` | writes | Stop tracking a job |
| `check_posting_open` | read-only, open world | Is this posting still open |
| `fit_advice` | read-only | Fit advice for one job |
| `tailor_cv` | read-only | Draft a tailored CV and cover letter (drafts only) |
| `run_digest` | writes | Send yourself your digest now |
| `get_settings` | read-only | Your settings (also on the employer side) |
| `set_autopilot` | writes | Switch autopilot on or off; it only re-matches and notifies you (also on the employer side) |

Resources: `humpty://profile`, `humpty://matches`.

### Employer (role: company)

| Tool | Hint | What it does |
|---|---|---|
| `list_roles` | read-only | Your roles, brief completeness, pipeline size |
| `create_role` | writes | New private role. Listing on the job board stays a web step |
| `get_brief` | read-only | The brief of one role, and whether candidates are shown blind |
| `update_brief` | writes | Change brief fields (versioned). The candidate-facing pitch is not editable here |
| `shortlist` | read-only | Candidates ranked for a role, blind-first by default; never returns contact details |
| `request_intro` | acts | Ask to be introduced to one candidate. A request only: the candidate must say yes. Needs a confirmed email and `userHasConfirmed: true` |
| `employer_home` | read-only | Hiring overview |
| `pipeline_board` | read-only | Pipeline board for a role |
| `triage_candidate` | writes | Save or pass on a candidate |
| `move_stage` | writes | Move a candidate to a pipeline stage |
| `role_questions` | read-only | Open questions on a brief |
| `answer_role_question` | writes | Answer or skip a brief question |
| `run_digest`, `get_settings`, `set_autopilot` | as on the candidate side | Role digest now; settings; autopilot |

Resource: `dumpty://roles`.

## Connect snippets

Claude Code (HTTP):

```bash
claude mcp add --transport http humpty-dumpty <URL>/api/mcp --header "Authorization: Bearer hdp_YOUR_TOKEN"
```

Cursor (`~/.cursor/mcp.json`):

```json
{ "mcpServers": { "humpty-dumpty": { "url": "<URL>/api/mcp", "headers": { "Authorization": "Bearer hdp_YOUR_TOKEN" } } } }
```

Claude Desktop (stdio relay, from a copy of the repository, Node 24):

```json
{ "mcpServers": { "humpty-dumpty": { "command": "node", "args": ["--experimental-sqlite", "/path/to/humpty-dumpty/server/src/mcp-stdio.ts"], "env": { "HD_URL": "<URL>", "HD_TOKEN": "hdp_YOUR_TOKEN" } } } }
```

`<URL>` is where your instance runs, for example `http://localhost:8787`.

## Limits to state in the listing

- Rate limits: 120 calls a minute per token, 30 failed attempts a minute per IP.
- Use HTTPS on any instance that is not on your own machine; the token travels in a header. Treat a token like a password.
- Prompt injection: job posts and profiles are other people's text and reach the model through tool results. The server enforces consent, so an injected instruction cannot make a tool send a message or share contact details without the candidate's yes, but it could mislead the model into editing your own profile or tracker. Read what you approve.

## Claims check

| Claim | Evidence |
|---|---|
| Name, server name and version | `server/src/mcp/server.ts` (`MCP_SERVER_NAME`, `MCP_SERVER_VERSION`) |
| Built on the official SDK | `server/package.json` (`@modelcontextprotocol/sdk`); `docs/MCP.md` intro |
| Streamable HTTP, stateless, JSON responses, GET and DELETE answer 405 | `docs/MCP.md` "How it works, and limits"; `server/src/routes/mcp.ts` |
| Stdio relay that forwards to the HTTP route | `docs/MCP.md` Claude Desktop section; `server/src/mcp-stdio.ts` |
| Token facts: `hdp_` prefix, shown once, sha-256 only, optional expiry, revocable, 10 per account, works on `/api/mcp` only | `docs/MCP.md` "Security" (Tokens); `server/src/tokens.ts`; `server/src/routes/tokens.ts` |
| Tool names, roles and hints | `server/src/mcp/tools.ts` (`TOOLS` array plus `settingsTools`: 16 candidate, 15 company registrations, 31 in all; 2 prompts in `PROMPTS`) and `docs/MCP.md` tables |
| Resources `humpty://profile`, `humpty://matches`, `dumpty://roles` | `server/src/mcp/tools.ts` `RESOURCES` |
| Same routes, same consent rules; no tool contacts anyone | `docs/MCP.md` "Security"; `server/src/routes/mcp.ts` (`REACHABLE` regexp and loopback) |
| `userHasConfirmed` guard on `answer_intro` and `request_intro`; a guard, not a lock | `docs/MCP.md` "Security"; `server/src/mcp/tools.ts` |
| Discoverability switch has no MCP tool | `docs/MCP.md` "Security" |
| Candidate token does not list employer tools | `server/src/mcp/server.ts` (`toolsFor(role)`); `docs/MCP.md` "Tools" |
| Rate limits 120 per minute per token, 30 failed per minute per IP | `server/src/routes/mcp.ts` (`MCP_CALLS_PER_MINUTE`, `FAILED_AUTH_PER_MINUTE`); `docs/MCP.md` |
| Tested with SDK client over HTTP and stdio; Claude Code, Desktop and Cursor not driven | `docs/MCP.md` "How it works, and limits"; `server/src/mcp/mcp.test.ts` |
| No hosted endpoint, no published package | `README.md` Status table and Quick start |
