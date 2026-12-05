# X thread draft

**Draft for the owner. Not posted.** Read [README.md](README.md) in this folder first. Do not tag people or companies and do not ask anyone to repost. Attach the demo video or GIF to post 1 once it exists ([demo-script.md](demo-script.md)); without it, drop the "video" wording. Each post is at most 280 characters (counted below).

**1/6**
I built Humpty & Dumpty: an open-source (MIT) hiring app with an AI agent on both sides. Self-hosted, one Node process plus SQLite. A candidate's agent and an employer's agent, and nobody is contacted until the candidate says yes.
https://github.com/vaibhav4046/humpty-dumpty

**2/6**
Humpty interviews a candidate by text or voice and builds a profile they can see and edit. Dumpty helps a hiring manager write a role brief and ranks candidates best-first, blind by default: no names until a candidate accepts an intro.

**3/6**
Before a candidate says yes they see exactly what would be shared (name, email, skills summary) and what would not (salary expectations, dealbreakers, goals, CV text). It never applies to a job or contacts anyone without the person's yes.

**4/6**
It speaks MCP: 28 tools and 2 workflow prompts, tested with the official MCP SDK client (the Claude Code, Desktop and Cursor setup snippets follow their docs; those apps were not driven). A client can search jobs, edit your profile or request an intro. Users can also bring their own Claude key or OpenAI-compatible endpoint (fake providers only in tests). The consent rules are enforced by the server, not the model. The model can be local (Ollama), hosted, or none at all.

**5/6**
What is measured is small: 5 chat messages, a 26-job synthetic pool, labels written by AI models. What is not: real users (none yet), voice with a real microphone, Claude as the model. I tested my own instance in three passes: 18 findings fixed with tests, 12 open, all listed in the repo. Not an outside audit.

**6/6**
Independent project inspired by public descriptions of Jack & Jill; not affiliated. I'm the author, and I'd like to hear where it breaks, especially the consent rules. Security reports: private reporting link in SECURITY.md.

## Character counts

Counted on 2026-12-04 with the link counted as 23 characters: post 1 is 254, 2 is 235, 3 is 239, 4 is 239, 5 is 254, 6 is 224. Recount if you change a post.

## Claims check

| Claim | Evidence |
|---|---|
| Open source, MIT; one Node process plus SQLite; self-hosted | `LICENSE`; `docs/ARCHITECTURE.md` (stack, storage) |
| Candidate agent and employer agent; nobody contacted until the candidate says yes | `README.md` "In 30 seconds"; `docs/ARCHITECTURE.md` flow 6; `server/src/mcp/mcp.test.ts` |
| Interview by text or voice; editable profile | `README.md` "What candidates get"; voice status in `docs/VOICE.md` (never run with a real mic, so "by voice" means the feature exists, not that it is proven) |
| Role brief; best-first; blind by default; names after acceptance | `docs/ARCHITECTURE.md` flows 5 and 6 |
| Shared / not shared lists | `docs/ARCHITECTURE.md` flow 6 (`willShare`, `willNotShare`); `README.md` "Consent cards" |
| Never applies or contacts anyone without the person's yes | `README.md` "What it will not do"; `docs/MCP.md` "Security" (no tool contacts anyone) |
| MCP, 28 tools and 2 prompts; SDK client only; consent enforced by the server | `docs/MCP.md` (tool tables, "Every tool goes through the app's own routes"); `server/src/mcp/tools.ts` |
| Model can be local, hosted or none | `server/src/config.ts` (`HD_LLM`); `docs/DEPLOY.md` section 5 |
| 5 messages, 26-job synthetic pool, labels by AI models | `docs/EVAL.md` sections 1 and 2 |
| No real users; voice not run with a real microphone; Claude not measured | `README.md` Status table; `docs/VOICE.md`; `docs/EVAL.md` section 3 |
| 18 fixed (three passes), 12 open, listed; own testing | `docs/SECURITY-FINDINGS.md` |
| Independent, inspired by public descriptions, not affiliated | `README.md` footer |
