# Connect an AI tool (MCP)

Humpty & Dumpty runs an [MCP](https://modelcontextprotocol.io) server, so Claude Code, Claude Desktop, Cursor or any MCP client can use your account: a candidate can search jobs, edit a profile, explain a match, keep a tracker and answer introductions; an employer can create a role, write the brief, see a shortlist and request an introduction.

It does nothing the web app does not already let you do, and it keeps every consent rule (see "Security" below). It is built on the official `@modelcontextprotocol/sdk`.

## 1. Make a token

Sign in, open **Account**, find **Connect an AI tool (MCP)**, name the token and press **Create token**. Copy it now: it is shown once and only its hash is stored. The page also fills the token into the setup snippets below.

A token belongs to your account and your role (candidate or hiring). Revoke it from the same page; it stops working on the next call. Optional expiry: 30, 90 or 365 days.

Over the API instead: `POST /api/tokens` with a signed-in session, see [API.md](API.md).

## 2. Connect

`<URL>` is where your instance runs, for example `http://localhost:8787`.

### Claude Code (HTTP, nothing to install)

```bash
claude mcp add --transport http humpty-dumpty <URL>/api/mcp --header "Authorization: Bearer hdp_YOUR_TOKEN"
```

### Cursor (HTTP)

`~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "humpty-dumpty": {
      "url": "<URL>/api/mcp",
      "headers": { "Authorization": "Bearer hdp_YOUR_TOKEN" }
    }
  }
}
```

### Claude Desktop (stdio)

Claude Desktop starts a local command. Use the stdio entry from a copy of this repository (Node 24):

```json
{
  "mcpServers": {
    "humpty-dumpty": {
      "command": "node",
      "args": ["--experimental-sqlite", "/path/to/humpty-dumpty/server/src/mcp-stdio.ts"],
      "env": { "HD_URL": "<URL>", "HD_TOKEN": "hdp_YOUR_TOKEN" }
    }
  }
}
```

Put it in `claude_desktop_config.json` and restart the app. The same entry works for any client that launches a command; Claude Code can use it too:

```bash
claude mcp add humpty-dumpty --env HD_URL=<URL> --env HD_TOKEN=hdp_YOUR_TOKEN -- node --experimental-sqlite /path/to/humpty-dumpty/server/src/mcp-stdio.ts
```

`mcp-stdio.ts` is a relay. It opens no database and holds no tool logic: it forwards the client's messages to `POST <HD_URL>/api/mcp` with your token and returns the answers. So the stdio and HTTP routes behave identically, and `HD_URL` can be any running instance. `HD_URL` defaults to `http://localhost:8787`; `HD_TOKEN` is required.

## Tools

Which tools you see depends on your account type. A candidate token does not list the employer tools, and the routes behind them refuse a candidate anyway.

Hints: `read-only` = changes nothing. `writes` = changes your own data. `acts` = has an effect on another person, so ask first.

### Candidate (Humpty)

| Tool | Hint | What it does |
|---|---|---|
| `search_jobs` | read-only | Search open jobs, ranked for your profile (filters: keywords, location, remote, pay, seniority, sort). Returns fit, reasons, gaps, pay, visa signal and what your own rules hid |
| `get_job` | read-only | One job in full with your fit. The apply link is the original posting |
| `explain_match` | read-only | Why a job fits or not: score breakdown, reasons, gaps, change since your profile last changed |
| `get_profile` | read-only | Your profile, how complete it is, what is missing, whether employers can discover you |
| `update_profile` | writes | Edit the profile with the same rules as the web editor (`PATCH /api/humpty/profile`): set or clear fields, add or remove list items |
| `list_tracker` | read-only | Jobs you track with status and notes |
| `add_to_tracker` | writes | Save a job or change its status or note. Only records what you say; "applied" applies to nothing |
| `remove_from_tracker` | writes | Stop tracking a job |
| `fit_advice` | read-only | Honest advice on one job: apply or not, strengths, what is missing, what to stress |
| `check_posting_open` | read-only | Is a posting still open? Reads its public page or board endpoint (by `jobId` or `url`) |
| `tailor_cv` | read-only | Draft a CV and cover letter for one job from your profile (or a pasted CV). Stored nowhere, sent nowhere |
| `run_digest` | writes | Send your own match digest now (to you only) |
| `get_settings`, `set_autopilot` | read-only, writes | Your settings; switch autopilot on or off (it only re-matches and notifies you) |
| `list_intros` | read-only | Introduction requests, with pay, fit, the employer's pitch and exactly what would be shared |
| `answer_intro` | acts, destructive | Accept or decline a pending introduction. Accepting shares your name, email and skills summary and cannot be undone. Needs `userHasConfirmed: true` |

Resources: `humpty://profile`, `humpty://matches`.

### Employer (Dumpty)

| Tool | Hint | What it does |
|---|---|---|
| `list_roles` | read-only | Your roles, brief completeness, pipeline size |
| `create_role` | writes | New private role. Listing on the job board stays a web step |
| `get_brief` | read-only | The brief of one role, whether candidates are shown blind |
| `update_brief` | writes | Change brief fields (versioned). The candidate-facing pitch is not editable here |
| `shortlist` | read-only | Candidates ranked for a role. Blind-first by default: no names until a candidate accepts. Never returns contact details |
| `request_intro` | acts | Ask to be introduced to one candidate. A request only: the candidate must say yes. Needs a confirmed email and `userHasConfirmed: true` |
| `employer_home` | read-only | Overview of every role: new candidates, saved, hired, intros pending or accepted, open brief questions |
| `role_questions` | read-only | The questions still open on a brief |
| `answer_role_question` | writes | Answer (`answer` object, shape per key) or `skip` one brief question |
| `triage_candidate` | writes | Save a shortlisted candidate to the pipeline or pass (archive). The candidate is not told |
| `pipeline_board` | read-only | The pipeline grouped by stage with counts (names hidden on blind roles until a yes) |
| `move_stage` | writes | Move a pipeline candidate to another stage. Intro stages move only through consent; `hired` may fire your own webhooks |
| `run_digest` | writes | Send yourself the candidate digest for one role now |
| `get_settings`, `set_autopilot` | read-only, writes | As for candidates |

Resource: `dumpty://roles`.

### Server admin (only the admin account)

If the token belongs to the server admin (the account whose email is `HD_ADMIN_EMAIL`, or the first account when that is unset), ten more tools are listed. Nobody else sees them, and the routes behind them refuse everyone else too. There is **no raw SQL tool and no table name is ever taken from a caller**: each tool runs one fixed query with bound values, so a leaked admin token can run these actions but cannot read password hashes, CVs or messages.

| Tool | What it does |
|---|---|
| `admin_overview` | Row counts, users by role, jobs by status and source, boards by status, database size, memory, uptime, scan and backup status |
| `admin_list_jobs` | Stored jobs by status, newest first, optional text filter |
| `admin_close_job` | Mark one job closed (asks the person first) |
| `admin_remove_job` | Delete one job row for good (asks the person first) |
| `admin_backup_now` | Write a database snapshot into the backups folder |
| `admin_run_scan` | Start one live-source scan in the background (asks the person first) |
| `admin_get_settings` / `admin_update_settings` | Read or change instance settings (the route validates every field) |
| `admin_list_domain_reviews` / `admin_decide_domain_review` | See and decide company-claim reviews |

A read-only token only gets the four read tools (`admin_overview`, `admin_list_jobs`, `admin_get_settings`, `admin_list_domain_reviews`).

### Prompts

Clients that support MCP prompts (Claude Code shows them as slash commands) get one ready workflow per account type:

- `daily_job_hunt` (candidate, optional `focus`): profile check, search, `fit_advice` and `check_posting_open` on the best 5, `tailor_cv` for the top 3 still open, `add_to_tracker` as saved, then a summary table. It never applies or marks anything applied.
- `fill_role` (employer, optional `roleId`): brief and open questions (asks you, never invents), `shortlist`, a summary of the best 5, then asks you which to save, pass or introduce; `request_intro` only after your yes.

### Read-only tokens

A token made with **Access: Read only** lists only the read-only tools above (no profile edits, tracker writes, intros or settings changes) and any write it attempts is refused by the server.

Results carry both `structuredContent` and a text copy (a one-line summary then the JSON), because some clients only show text.

## Security

- **Every tool goes through the app's own routes.** A tool call is dispatched in-process to the same `/api/humpty/*`, `/api/dumpty/*` or `/api/settings` route the web app calls, as you. The same validation, role check, blind-first rule, verified-email rule and consent rules therefore apply, and a rule added to a route applies to MCP too. A refusal comes back as the tool error text.
- **No tool contacts anyone.** No tool takes free text addressed to a person. `request_intro` creates a request: the candidate gets the role's stored pitch through the usual flow and no name or contact detail reaches the employer until they accept. `answer_intro` is the candidate's own decision. Applying to a job is never done for you.
- **A human yes for the two outward actions.** `answer_intro` and `request_intro` refuse unless `userHasConfirmed` is `true`, and their descriptions tell the model to pass it only after you said yes. This is a guard against accidents, not a lock: a model that lies can set it. The ultimate guard is the consent model itself (a request still needs the candidate's own yes) plus your client's approval prompt for tools marked non-read-only.
- **Candidates are invisible to employers until they opt in** (the "discoverable" switch on the web app). There is no MCP tool for that switch, on purpose.
- **Tokens.** 32 random bytes, prefix `hdp_`, stored as sha-256 only, shown once, optional expiry, `last used` recorded. A token works on `/api/mcp` and, as `Authorization: Bearer`, on the REST API ([API.md](API.md#bearer-tokens-on-the-rest-api)); it is never accepted for token management, your model key, password, account deletion or admin routes. Scope `write` (default) or `read`. At most 10 live tokens per account. Revoking is immediate. A deleted account's tokens stop working.
- **Rate limits.** 120 calls a minute per token (MCP and REST together), 30 failed attempts a minute per IP.
- **Treat a token like a password.** Anyone holding it can do what the tools do as you. Use HTTPS on any instance that is not on your own machine (the token travels in a header). Prefer an expiry for tokens on shared machines.
- **Prompt injection.** Job posts and candidate profiles are other people's text and reach the model through tool results. The consent rules above are enforced by the server, not by the model, so an injected instruction cannot make a tool send a message or share contact details without the candidate's yes. It could still mislead the model into editing your own profile or tracker; read what you approve.
- **Search and match calls record bookkeeping** (the "how did this fit change" history and what you were shown, as the web app does). They change no profile data.

## How it works, and limits

- Streamable HTTP, stateless: every POST is answered with JSON, `GET` and `DELETE` on `/api/mcp` answer `405` (allowed by the spec). No server-initiated notifications.
- To run a tool the server creates a two-minute session row for you, calls the route inside the process, and deletes the row when the request ends. It never leaves the server.
- Tested in `server/src/mcp/mcp.test.ts`: auth failures, revocation, expiry, role separation, a candidate flow (profile, search, match explanation, tracker), a company flow that ends in an intro request still waiting for the candidate's yes, a declined intro, rate limit, the stdio entry driven by a real client against a real HTTP server, the newer candidate and pipeline tools, read-only tokens and both prompts. Bearer REST is tested in `server/src/rest-bearer.test.ts`.
- Not tested: Claude Code, Claude Desktop and Cursor themselves (none were driven); the commands and config snippets follow their documented formats. The SDK client was used for every test above.
