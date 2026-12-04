# Demo script: a 60 to 90 second screen recording

**Draft for the owner.** I have not recorded this and have not run every step in a browser while writing it. The labels below were read from the web source on 2026-12-04 (`web/src/pages/...`), so they are exact, but **rehearse the whole thing once before recording** and fix any step that behaves differently. Nothing here is posted anywhere.

No audio is needed. Do not demo voice: it was never run with a real microphone (`docs/VOICE.md`), so showing it would claim more than is proven. Use captions instead of narration, or add a voice-over afterwards.

## Setup (off camera)

1. Node 24. A clean data directory so no earlier accounts show: `HD_DATA_DIR=./demo-data HD_LLM=off node scripts/humpty.mjs` (PowerShell: `$env:HD_DATA_DIR='./demo-data'; $env:HD_LLM='off'; node scripts/humpty.mjs`).
   - `HD_LLM=off` makes the built-in rules brain answer, so the recording is repeatable and does not depend on a model. If you prefer a local model, run Ollama with `qwen3.5:4b` and leave `HD_LLM` unset; replies will vary.
   - Demo data is on by default on localhost (48 fictional jobs, 96 fictional candidates). Leave it on. Mail is not configured, so new accounts start confirmed and no email is needed.
   - Optional: `HD_LIVE_JOBS=off` to keep the job list to the fictional ones and avoid live requests during the recording.
2. Two browser windows (or one normal and one private) at 1280 by 720, zoom 100 percent, side by side or switched with a hard cut. Window A for the candidate, window B for the employer.
3. Use fictional names and addresses only (for example "Marisol Quennell", `marisol@example.com`). Never show a real email, a token or a key on screen.
4. Screen recorder at 30 fps, no cursor trails. Have the repository README open in a third tab for the last shot.

## Script (about 85 seconds)

Times are targets. Captions in quotes go on screen as text.

| Time | Window | Do exactly this | Caption |
|---|---|---|---|
| 0:00 to 0:05 | Terminal | Show the launcher printing `Humpty & Dumpty is running: http://127.0.0.1:8787` | "One command. One Node process, one SQLite file." |
| 0:05 to 0:12 | A | Open the URL. Landing page. Click through to **Create account**. Choose **a candidate**. Name `Marisol Quennell`, email `marisol@example.com`, an 8+ character password. Press **Create account** | "No hosted service. Your instance, your data." |
| 0:12 to 0:27 | A | On the **Chat** tab, type: `I'm a senior frontend engineer in Leeds, 6 years of React and TypeScript. I want remote or hybrid, at least 70000 GBP, and no on-call.` Press enter. When the reply ends, show the strip of what Humpty understood (one line per change, each with **Undo**). Click **Undo** on one line, then type a short correction | "Humpty builds a profile you can see, edit and undo." |
| 0:27 to 0:34 | A | Open the **Intros** tab. Show the status **Not discoverable**. Do not switch it on yet | "New accounts are invisible to employers until you choose." |
| 0:34 to 0:44 | A | Open **Explore**. Scroll the ranked list, open one role. Show the one-line take, the reasons, the gaps and the pay line (stated or labelled estimate) | "Every match shows its reasons and gaps." |
| 0:44 to 0:48 | A | Back on **Intros**, press **Let employers find me (you approve every intro)**. Tag turns to **Discoverable** | "Opt in, and you still approve every intro." |
| 0:48 to 0:58 | B | Sign up as **hiring** (`odalys@example.com`, "Odalys Brennock"). Under "Write a role by chatting", enter role title `Frontend Engineer`, company `Thistlefold Labs`, press **Brief Dumpty**. In the chat type: `We need a senior React and TypeScript engineer, hybrid in Leeds.` Show the brief filling in | "Dumpty writes the brief with you." |
| 0:58 to 1:10 | B | Open the **Candidates** tab. Show the best-first list: names appear as initials (blind), with fit labels and reasons. Open one candidate. Point at the note "Name and employer are hidden until they say yes to an intro" | "Ranked best-first. Blind by default: no names." |
| 1:10 to 1:20 | B | Press **Request intro**, then **Send intro request**. Show "Intro requested. It goes ahead only if they say yes." Open the **Pipeline** tab. For a demo candidate the answer arrives after a few seconds (about 4 s, `HD_SEED_INTRO_MS`); show the stage move | "Nothing is shared until the candidate says yes." |
| 1:20 to 1:25 | README tab | Scroll to **What it will not do** and then the **Status** table | "No auto-apply. No outreach without a yes. No telemetry. Early: no real users yet." |
| 1:25 to 1:30 | End card | Repository URL and the line "Independent project inspired by public descriptions of Jack & Jill; not affiliated. MIT." | `github.com/vaibhav4046/humpty-dumpty` |

If you need to cut to 60 seconds, drop the Explore shot and the undo, and shorten the employer chat to one message.

## Optional 15-second add-on: connect an AI tool (MCP)

Only if you want it, and only with a token you revoke immediately afterwards.

1. Window A, **Account**, find **Connect an AI tool (MCP)**, name the token, press **Create token**.
2. Show the pre-filled `claude mcp add --transport http humpty-dumpty ...` snippet. **Blur or crop the token** and revoke it from the same page once the recording is done.
3. Do not show a live MCP client session unless you have run one yourself (the clients were not driven during development; only the SDK client was; `docs/MCP.md`).

## What the video must not imply

- That a real candidate and a real employer exist. Say "fictional demo data" in a caption on the first Explore or Candidates shot.
- That the model is smart: with `HD_LLM=off` it is a rules-based interviewer, and the app says so on screen. Leave that note visible once.
- That voice works end to end. Do not show it.
- That it was tested on a real host. It was run locally.

## Before publishing the video

- Put it (or a GIF cut) at the top of the README and change the Status table row "Demo video or GIF: Not made yet".
- Watch it once with the sound off and once frame by frame for any leaked email, token or path with your username.

## Claims check

| Claim | Evidence |
|---|---|
| Launcher prints `Humpty & Dumpty is running: http://<host>:<port>` and uses one Node process | `scripts/humpty.mjs` |
| One SQLite file, no hosted service | `docs/ARCHITECTURE.md` (storage); `README.md` Status table |
| Sign-up screen has "a candidate" / "hiring" choice, name, email, password (8+), **Create account** | `web/src/pages/AuthPage.tsx` |
| Mail not configured means new accounts start confirmed | `docs/FREE-HOSTING.md` (Render section: "Without any mail ... every account starts confirmed"); `server/src/app.ts` signup |
| Demo data: 48 fictional jobs, 96 fictional candidates, on by default locally; demo candidates answer intros after about 4 s | `server/src/seed.ts`; `server/src/config.ts` (`HD_DEMO_DATA=auto`); `server/src/services.ts` (`SEED_INTRO_DELAY_MS`, `HD_SEED_INTRO_MS` default 4000) |
| `HD_LLM=off` uses the rules brain; the app says which brain is active | `server/src/config.ts`; `server/src/llm.ts`; `web/src/components/BrainNote.tsx` |
| Tabs Home, Explore, Chat, Tracker, Intros, Mock interview, Salary, Settings | `web/src/pages/HumptyApp.tsx` (`TABS`) |
| After each reply, one line per change with Undo | `web/src/pages/humpty/HeardStrip.tsx`; `docs/ARCHITECTURE.md` flow 1 |
| "Not discoverable" tag and the opt-in button `Let employers find me (you approve every intro)` | `web/src/pages/humpty/Discoverable.tsx`; `web/src/pages/humpty/profileLogic.ts` (`OPT_IN_LABEL`) |
| New accounts are not visible to employers until they opt in | `README.md` "Discoverability is opt-in"; `docs/ARCHITECTURE.md` flow 1 |
| Explore shows a take, reasons, gaps and pay (stated or labelled estimate) | `README.md` "Honest matches"; `server/src/feed.ts` |
| Employer create-role form: Role title, Company, **Brief Dumpty**; tabs Brief, Candidates, Pipeline, Fairness & hooks | `web/src/pages/DumptyApp.tsx` (`NewRole`, tab list) |
| Shortlist is best-first and blind by default; the note about names hidden until a yes | `web/src/pages/dumpty/Shortlist.tsx` ("Name and employer are hidden until they say yes to an intro"); `docs/ARCHITECTURE.md` flow 6 |
| **Request intro** then **Send intro request**; message "Intro requested. It goes ahead only if they say yes." | `web/src/pages/dumpty/Shortlist.tsx` |
| MCP token creation under Account, "Connect an AI tool (MCP)", pre-filled snippets | `web/src/pages/McpConnect.tsx`; `docs/MCP.md` section 1 |
| What it will not do; Status table; footer wording | `README.md` |
| Voice never run with a real microphone | `docs/VOICE.md` ("NOT verified") |
| Not every step was run while writing this script | This file's opening note. Rehearse before recording |
