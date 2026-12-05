# Show HN draft

**HN guidelines ask that comments are not generated or AI-edited text. Rewrite this comment in your own words before posting; use the draft only as a fact list.**

**Draft for the owner. Not posted. Posting is yours to do, from your own account, as the author.** Read [README.md](README.md) in this folder first (checklist and rules).

## Title (80 characters or fewer; HN titles start with "Show HN:")

```
Show HN: Self-hosted AI agents for candidates and employers, consent-first
```

URL to submit: `https://github.com/vaibhav4046/humpty-dumpty` (no hosted demo exists; it runs on your machine, which is what Show HN expects you to say plainly).

## First comment (post it yourself right after submitting)

Hi HN, I'm the author.

Humpty & Dumpty is an open-source (MIT) hiring app with an AI agent on each side. Humpty interviews a candidate, by text or voice, and builds a profile they can see and edit. Dumpty helps a hiring manager write a role brief and ranks candidates best-first, blind by default. The two connect only through an introduction, and the intro goes out only after the candidate says yes. Before answering, the candidate sees exactly what would be shared (name, email, skills summary) and what would not (salary expectations, dealbreakers, goals, other roles they track, CV text).

Why I built it: the open-source job-search tools I could find on GitHub (career-ops, ai-job-search, Resume-Matcher) are candidate-only, and the products I know of with an agent on both sides are closed, hosted services. I wanted to see whether an open, self-hosted, consent-first version of the two-sided idea works. It is an independent project inspired by public descriptions of Jack & Jill. It is not affiliated with them.

To try it (there is no hosted demo, so it runs on your machine; Node 24):

```
git clone https://github.com/vaibhav4046/humpty-dumpty
cd humpty-dumpty && npm ci
node scripts/humpty.mjs
```

On a fresh local install, 48 fictional jobs and 96 fictional candidates fill the screens so you can click around as either side. No model is needed: without Ollama or an API key it uses a built-in rules-based interviewer, and the app tells you which brain is active.

What it is made of: one Node process, `node:sqlite`, Hono, React. No sign-up with any outside service (accounts live in your own SQLite file), no telemetry. The model is your choice (local Ollama, an OpenAI-compatible server, or none), and each user can connect their own Claude key or OpenAI-compatible endpoint (key encrypted at rest, AES-256-GCM, never shown again; tested with fake providers only, no real provider was called). Speaks MCP: 28 tools and 2 workflow prompts, tested with the official MCP SDK client over HTTP and stdio; the setup snippets for Claude Code, Claude Desktop and Cursor follow their docs but those apps were not driven. There is also a REST API with personal access tokens (read or write scope), OpenAPI at /api/openapi.json.

How it was built: AI coding tools were used to write much of the code; I reviewed, tested and directed it.

More features: employer pipeline stages (screen, interview, offer, hired) with event history, allowed-move rules, candidates always told the outcome and funnel numbers; intros to real candidates need a verified company domain; roles from a pasted job description or the employer's own job board. Candidates keep achievements per job (the tailored CV uses only them), get follow-up dates and nudges, and autopilot can pre-draft tailored CVs for review (it never sends). CV upload reads PDF/DOCX in the browser and the file is never uploaded (a real .docx file was not tested). Job search takes about 0.3 s warm at 5,000 jobs on my laptop.

What I measured, and it is small: on a 26-job synthetic pool and 12 profiles, the ranker got mean NDCG@5 of 0.966 and 0.972 against two sets of machine-written labels (no human labelled anything). Reading a profile from one chat message: 41/45 fields with the rules brain, 44/45 with a local 4B model, on five messages. Swapping names on profiles never changed a score in 190 comparisons. These are smoke checks, not benchmarks. All of it is in docs/EVAL.md with the caveats.

What is not proven: there are no real users, employers or candidates yet, so no one has had an intro through it. Voice has never been run with a real microphone, and my target of under 1.5 s from end of speech to first audio is not met on the one machine I measured. Claude as the model was tested only against a fake client. Federation between instances was tested with two in-process instances, not two real servers. I attacked my own instance in three passes and wrote it up: 18 findings fixed with tests, 12 open and listed in docs/SECURITY-FINDINGS.md. That is my own testing, not an outside audit.

What I would most like from you: try to break the consent rules (anything that shows a name or contact detail before a candidate says yes would be a serious bug; there is a private reporting link in SECURITY.md), tell me where the scoring is unfair, and tell me what is missing.

Repo: https://github.com/vaibhav4046/humpty-dumpty

## Replying to comments (author's notes, not for posting)

- Answer everything, including the unfriendly comments, with facts from the README or docs and a link.
- "Isn't this just a clone of X?" Say it is independent, inspired by public descriptions, not affiliated, and that no code or data of theirs was used. Do not argue about it further.
- "Where's the demo?" Say there is no hosted instance; a recorded demo is in the README if you have added it (see `demo-script.md`).
- If someone finds a claim here that is wrong, thank them, fix the README, and say so in the thread.
- Never ask anyone to upvote. Never link this thread to ask for votes.

## Claims check

| Claim | Evidence |
|---|---|
| Open source, MIT | `LICENSE` |
| An AI agent on each side; Humpty interviews by text or voice and builds an editable profile; Dumpty helps write a brief and ranks best-first, blind by default | `README.md` ("In 30 seconds", "What employers get"); `docs/ARCHITECTURE.md` (domain flows 1, 5, 6) |
| Intro goes out only after the candidate says yes; consent card lists will-share and will-not-share items | `docs/ARCHITECTURE.md` flow 6 (`willShare`, `willNotShare`); `server/src/consent.ts`; `server/src/security.api.test.ts`; `server/src/mcp/mcp.test.ts` (intro request waits for the candidate; a declined intro) |
| career-ops, ai-job-search and Resume-Matcher are candidate-only; closed products have both sides | READMEs of those repos read 2026-12-04 (see the table in `README.md` "How it compares"); TechCrunch article linked there (Jack for candidates, Jill for employers). "Closed" rests on no public repository found (GitHub search, 2026-12-04) |
| Independent, inspired by public descriptions, not affiliated | `README.md` footer and "Where the idea came from" |
| 48 fictional jobs and 96 fictional candidates on a fresh local install | `server/src/seed.ts` (48 job rows counted, `seedCandidates(count = 96)`); `HD_DEMO_DATA=auto` in `server/src/config.ts` |
| Works without a model, app says which brain is active | `server/src/llm.ts` (auto mode ends at the rules brain); `GET /api/health` `llm` field (`server/src/app.ts`) |
| One Node process, `node:sqlite`, Hono, React; no sign-up with any outside service; no telemetry | `docs/ARCHITECTURE.md` (stack); `server/package.json`, `web/package.json` (no analytics dependency); `README.md` "What it will not do" |
| Model is your choice: Ollama, OpenAI-compatible, none; users can bring their own Claude key | `server/src/config.ts` (`HD_LLM`); `server/src/llm.ts` |
| MCP server with 28 tools and 2 workflow prompts; tested with the SDK client over HTTP and stdio | `docs/MCP.md`; `server/src/mcp/tools.ts` (16 candidate + 15 employer registrations; `get_settings`, `set_autopilot` and `run_digest` exist for both roles). The setup snippets follow those clients' documented formats; the clients themselves were not driven (`docs/MCP.md`, last section), so do not say "tested with Claude Code" |
| Bring your own model: Claude key or OpenAI-compatible endpoint, AES-256-GCM at rest, tested with fake providers only | `server/src/userllm.test.ts`; `docs/BYO-MODEL.md` |
| REST API with personal access tokens; OpenAPI | `server/src/rest-bearer.test.ts`; `docs/openapi.json` |
| Pipeline stages, verified domain for intros, candidate features, 0.3 s search at 5,000 jobs on the author's laptop | `server/src/pipeline.test.ts`; `docs/API.md`; measured once by the author, not re-run for this draft |
| Built with AI coding tools, reviewed and directed by the author | Author's statement |
| NDCG@5 0.966 and 0.972; machine-written labels; 26-job pool; 12 profiles | `docs/EVAL.md` section 1 |
| 41/45 rules brain, 44/45 local 4B model, five messages | `docs/EVAL.md` section 2 |
| Names swapped, 190 comparisons, no score change | `docs/EVAL.md` section 4; `server/src/eval/bias.test.ts` |
| No real users or intros yet | `README.md` Status table ("Real users, employers, a network: none yet") |
| Voice never run with a real microphone; 1.5 s target not met on the one machine | `docs/VOICE.md` ("The short version", "NOT verified") |
| Claude tested only against a fake client | `docs/EVAL.md` section 3; `server/src/llm.claude.test.ts` |
| Federation tested with two in-process instances | `docs/FEDERATION.md` last bullet; `server/src/federation.test.ts` |
| 18 findings fixed with tests (three passes), 12 open, own testing not an audit | `docs/SECURITY-FINDINGS.md` (F-01 to F-07; second pass O-01/05/06/07/08; third pass T-01 to T-06; open table section 2) |
| Private reporting link exists | `SECURITY.md`; private vulnerability reporting was enabled on 2026-12-04 (`gh api repos/vaibhav4046/humpty-dumpty/private-vulnerability-reporting`) |
| Launcher command works | Run on Windows with Node 24 (`README.md`); **not run by hand on Linux or macOS**. Re-check on a clean machine before posting |
