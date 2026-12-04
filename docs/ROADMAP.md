# Roadmap: the free, open two-sided hiring network

Written 2026-12-04. Everything here costs nothing to run. Items marked "to verify" have not been checked yet.

## 1. What the market looks like (checked on GitHub and the web, 2026-12-04)

| Project | Stars | What it is |
|---|---|---|
| career-ops-hq/career-ops | 86,500 | Candidate-only. Runs on your machine inside Claude Code. Scores a job, tailors the CV, never submits for you |
| ai-job-search-dev/ai-job-search | 74,555 | Candidate-only. Fork, fill in a profile, Claude Code commands for scrape, apply, interview |
| srbhr/Resume-Matcher | 29,520 | Candidate-only. Self-hosted resume tailoring, SQLite, any model, has an MCP server |
| Open-source two-sided hiring marketplace | none found | Searches for "open source ats", "job board open source", "recruiting agent" returned nothing above 50 stars |

Jack & Jill (closed, about $60M raised, London): Jack talks to candidates by voice, email and WhatsApp; Jill interrogates the employer about the role; when both agree, a direct intro happens. Reported: 25,000+ interviews arranged (company and investor figure). Also reported: a security firm's agents got into its systems in March 2026 and read staff personal data. Recruitment AI is "high-risk" under Annex III of the EU AI Act.

What the big repos have in common:

1. A true personal story with numbers ("740 listings, 68 applied, 12 interviews, 1 offer").
2. One command to start.
3. Local-first, any model, no account.
4. A plain list of what it will **not** do (no auto-submit, no email sent, no phone-home).
5. They plug into the agent tools people already use (Claude Code skills, MCP).

What none of them have: the employer side, consent-based intros, a shared network. That is the gap this project fills.

## 2. Position

**The only open-source hiring network with an agent on both sides. Free, self-hosted, consent-first.**

Wording stays honest: an independent project inspired by public descriptions of Jack & Jill, not affiliated, no proprietary code or assets used. It is not "reverse engineered" and not "copied", and the README should say neither. Nobody on this project has seen their code.

We do not claim to beat them on reach. We claim what they cannot: you can read the code, run it yourself, keep your data, and pay nothing.

## 3. What we will not add

- **MongoDB.** The data is relational (people, roles, intros, consents) and SQLite already handles it in one file with no service to run. A second database doubles the setup for no gain. Revisit only if one instance outgrows a single machine; then the step is Postgres.
- **Auto-apply bots or mass outreach.** Consent-first is the product.
- **Paid services as a requirement.** Every paid thing must have a free path that works.

## 4. Phases

Each phase ends with a check that can be run, and nothing is called done without it.

### Phase 0: first five minutes (about 1 week)

- One command start: `npx humpty-dumpty` and `docker run` (image published free on GitHub Container Registry).
- README rewritten around the gap in section 2: a 30-second demo GIF, the "will not do" list, the measured numbers from `docs/EVAL.md`.
- Free hosting that keeps data. Render free wipes the database on restart. Options to verify: off-host backup to a free object store using the existing `HD_BACKUP_URL`, or a free libSQL/Turso database.
- "Resend confirmation" page for signed-out users; "one year" read as 1.
- Done when: a stranger goes from the README to a working chat in under 5 minutes, timed.

### Phase 1: MCP server (about 1 week)

- Official `@modelcontextprotocol/sdk`. Stdio for local use, HTTP at `/api/mcp` with a per-user token.
- Candidate tools: search jobs, read and update profile, explain a match, tracker, answer an intro. Employer tools: create a role, brief, shortlist, request an intro.
- Every tool obeys the same consent rules as the web app. No tool contacts a person.
- Done when: Claude Code and Claude Desktop can run a full search-to-intro flow through MCP against a local server, with tests.

### Phase 2: voice that feels live (1 to 2 weeks)

Today: browser speech recognition and browser speech synthesis (`web/src/voice`). Free, but quality depends on the browser.

- In-browser Whisper (transformers.js on WebGPU) for speech-to-text and Kokoro (kokoro-js) for the voice. Both run on the user's machine: no server cost, audio never leaves the device. To verify on a 6 GB laptop GPU and on a phone.
- Voice activity detection and barge-in (the agent stops talking when you start).
- Fallback order: in-browser models, then browser built-ins, then text.
- Optional later: a self-hosted Pipecat or LiveKit Agents server for phone calls.
- Done when: measured time from end of speech to first audio is under 1.5 seconds on the test laptop, and a full onboarding can be done by voice only. No "AGI" claim; we publish the latency numbers.

### Phase 3: free brains, measured (1 week)

- Model order stays: Claude if a key is set, local Ollama, a free hosted preset, in-browser model (WebLLM, to verify), offline rules.
- A human-labelled match set: 100 real postings against 20 profiles, labelled by people. Today's labels are machine-made.
- The eval table in `docs/EVAL.md` re-run for every brain, including Claude once a key exists.
- Done when: the README shows one table with every free brain's score and speed.

### Phase 4: candidate features the leaders have (2 weeks)

- "Is this posting still open?" check before any work.
- Fit score with plain "skip this one" advice and the reason.
- CV tailoring and cover letter that cannot invent facts: a check in code rejects any number, employer or skill not in the source CV.
- PDF export. Never auto-submit.
- Done when: each has tests, and the fabrication check has a red-team test set.

### Phase 5: the network (2 to 3 weeks)

- Federation: self-hosted instances share public roles and opt-in, anonymised candidate cards through signed JSON feeds. An intro still needs a yes from both sides.
- Admin approval queue for domain claims the name check refuses.
- EU AI Act groundwork: every match shows its reasons, every automated decision is logged, a person can always override, a bias report runs on the eval set.
- Done when: two instances on different hosts complete an intro across the federation in a test.

### Phase 6: security (ongoing, starts in Phase 0)

- Written threat model, `SECURITY.md`, dependency and secret scanning in CI.
- An attack pass on our own instance after each phase. A closed competitor was breached; an open one gets read by everyone, so this is the selling point or the embarrassment.
- Done when: each phase's findings are fixed or listed openly.

### Phase 7: launch

- A true story with real numbers from real use. If there are no real users yet, the story is the build and the measurements, and it says so.
- Demo video, Show HN, r/selfhosted, the MCP directories. Drafts are prepared; the owner posts them.
- No star-buying, no fake testimonials, no made-up traction.

## 5. Order and why

Phase 0, then 1, then 2. First-run and MCP reach the same audience that gave the leading repos their stars, and they are small. Voice is the visible match for Jack & Jill. Phases 3 to 5 are what make it a real replacement instead of a demo.

## 6. What decides whether this gets stars

Not in our control: timing and luck. In our control: the five traits in section 1, a real gap (two-sided, open), and honest numbers. A star count cannot be promised.

## Sources

- https://github.com/career-ops-hq/career-ops
- https://github.com/ai-job-search-dev/ai-job-search
- https://github.com/srbhr/Resume-Matcher
- https://thenextweb.com/news/jack-and-jill-40m-series-a
- https://siliconangle.com/2026/09/16/jack-jill-raises-40m-to-change-the-face-of-job-hunting-with-ai-agents/
- https://techcrunch.com/2025/10/16/jack-jill-raises-50-million-to-bring-conversational-ai-to-job-hunting
- https://dev.to/dograh/the-open-source-voice-ai-stack-every-developer-should-know-in-2026-4363
- https://livekit.com/blog/best-open-source-voice-and-video-ai-agent-frameworks
