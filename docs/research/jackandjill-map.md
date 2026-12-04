# Jack & Jill competitor map

Prepared 4 Dec 2026 from public sources and ordinary visitor use only. Domain verified: **jackandjill.ai** (operator: Tinker Tailor Talent Ltd, London; app at app.jackandjill.ai). Nothing here comes from signing in, calling their API, reading their bundles or contacting anyone.

Evidence labels used throughout:
- **OBSERVED** read on a public page of theirs (site, docs, privacy, terms, public job posts, Ashby careers pages).
- **CLAIMED** their own statement (marketing, blog, press release, founder quote). Not independently checked.
- **REPORTED** by a third party (press, review sites, Trustpilot, a vendor case study, a security firm).
- **INFERRED** my reasoning from the above. Labelled as a guess.

Earlier work: the owner's own signed-in session (home, explore/inbox, tracker, role detail) is already summarised in `README.md` ("What was and was not reverse-engineered"). I did not re-derive it and did not use any bundle or API information in this document. Where I mention it I say "owner session".

---

## 1. Verdict: why people use Jack & Jill

People use it because it is free, takes one conversation instead of a CV rewrite, and promises to skip the application pile: Jack (the candidate agent) learns what you want in a 10 to 20 minute voice or text chat, then shows a short list of jobs and, when the employer side agrees, introduces you straight to a hiring manager. The free extras (mock interviews, salary benchmarking and negotiation prep, career coaching, application feedback) make it feel like a recruiter plus a coach, and the other side of the market is real: roughly 5,000 to 7,000 mostly Seed-to-Series-C companies (Ramp, Attio, Maze, Tavus and similar) signed up to hire through Jill, so an intro can lead to an actual founder or hiring manager. Employers use Jill because it costs 10 percent of first-year salary only on a hire, delivers a shortlist in minutes, and sits in their ATS and Slack. The weak spots are consistent across reviewers: stale, duplicate, wrong-country or invented roles, an assistant that forgets context across chat/voice/WhatsApp/email, glitchy voice, promised intros that never arrive, and no published hire outcomes. Confidence: high on what it is and how it is priced, medium on how it works, low on how well it works (nobody independent has measured outcomes; ~240 Trustpilot reviews average 3.9/5 with a 19 percent one-star share).

---

## 2. Feature inventory

### Candidate side (Jack)

| Feature | What the user experiences | Evidence | Source |
|---|---|---|---|
| Intake conversation | Talk (voice call from the dashboard) or type/dictate for roughly 10 to 20 minutes about your story, goals, dealbreakers and pay. Skipping it still gives matches, but the terms warn they will be less relevant. Sign-up can start from a LinkedIn profile or CV. | OBSERVED (10 min on marketing pages, "approximately 20 minutes" in Job Seeker terms) | https://www.jackandjill.ai/jack , https://www.jackandjill.ai/terms |
| Voice as the main door | About 40 percent of new users start with a voice call, the other 60 percent use in-app dictation/text. Intake calls run 15 to 20 minutes, free conversations from a few minutes to over an hour. | REPORTED (vendor case study, STT supplier) | https://www.reson8.dev/blog/jack-and-jill |
| Daily job scan | Jack says it scans about 15 million job posts a day (including roles of the ~5,000+ companies using Jill) and surfaces "a focused handful". Marketing mock cards show a match percent, company, title, location and pay band. | CLAIMED (scale); OBSERVED (card layout is a mock-up) | https://www.jackandjill.ai/jack |
| Match feedback loop | You answer yes or no per match; Jack "gets sharper". Declines record a reason. | CLAIMED | https://www.jackandjill.ai/jack , https://www.jackandjill.ai/jill/state-of-hiring |
| Direct introductions, no application | When Jack and Jill both see a fit, Jack asks you (email or WhatsApp) and, on yes, Jill emails both sides. No contact details move before both agree. Most intros complete within days. | OBSERVED (documented flow), CLAIMED (outcomes) | https://www.jackandjill.ai/docs/introductions |
| Intro acceptance rate | They claim more than half of intro requests get a positive reply (vs 9.4 percent for cold email benchmarks). | CLAIMED | https://www.jackandjill.ai/blog/passive-candidates |
| Visibility control | Candidates set themselves open, selective or hidden; hiring teams cannot see private job-search status. | CLAIMED (blog), OBSERVED (docs: status not visible) | https://www.jackandjill.ai/blog/ai-sourcing-is-broken-by-design , https://www.jackandjill.ai/docs/search-and-candidate-discovery |
| Mock interviews | Voice interview with Jack tailored to a specific role and company, with feedback on structure and specifics (sample "Strong / Improve" notes). Engineers get coding-interview practice per one summary. | OBSERVED (page), REPORTED (coding practice not confirmed on the engineer page itself) | https://www.jackandjill.ai/mock-interviews |
| Salary benchmarking and negotiation | Benchmark by role, level, city including equity and bonus; a negotiation plan with suggested wording; rehearsal; advice not to reveal current pay. Benchmark source is not named ("real jobs"). | OBSERVED | https://www.jackandjill.ai/salary-negotiation |
| Career clarity coaching | Free conversation that ends in a short list of directions checked against live roles. | OBSERVED | https://www.jackandjill.ai/career-clarity |
| SuperApply | Pre-submission application feedback: simulates how screening systems and a recruiter read your profile, formatting/style checks, a fit estimate per role to help you choose where to apply. Jack never submits for you. | OBSERVED | https://www.jackandjill.ai/applicationfeedback |
| Job tracking | A board that holds saved and applied roles from first look to offer. | OBSERVED (marketing line); REPORTED (reviewer saw saved/applied board) | https://www.jackandjill.ai/jack , https://resumeup.ai/blog/jack-and-jill-review |
| Always-on for passive users | Jack keeps watching while you work; the company says only about 1 in 5 users is actively applying and about 9 in 10 would move for the right role. Updates your profile from later chats and detects job changes. | CLAIMED | https://www.jackandjill.ai/blog/passive-candidates , https://www.jackandjill.ai/blog/ai-sourcing-is-broken-by-design |
| Multi-channel | Voice, in-app chat, email and WhatsApp are all named as channels, with one profile updated from all of them. | CLAIMED (blog), REPORTED (Trustpilot users mention WhatsApp, email and in-app context loss) | https://www.jackandjill.ai/blog/ai-sourcing-is-broken-by-design , https://thenextweb.com/news/jack-and-jill-40m-series-a |
| Public role pages and rankings | Job pages hosted on jackandjill.ai whose only apply action is "Talk to Jack"; daily "London 50" and "SF 50" demand rankings built from candidate engagement; role hiring guides; salary benchmark pages; company career pages (about 50) built from public sources. | OBSERVED (llms.txt, hot-jobs index, a job page) | https://www.jackandjill.ai/llms.txt , https://www.jackandjill.ai/hot-jobs-index/london |
| Recording and transcripts | Voice calls are recorded and transcribed; recordings never shown to employers; anonymised transcripts may improve matching; no voiceprints; not sold or licensed for third-party training. | OBSERVED | https://www.jackandjill.ai/privacy |
| Candidate-side exposure from owner session | Home/explore/inbox, tracker, role detail with unseen markers, a right-to-work style filter and honest "estimated salary" labelling were seen in the owner's own signed-in session. | REPORTED (owner session, per Humpty README; not re-verified) | `README.md` |

### Employer side (Jill)

| Feature | What the user experiences | Evidence | Source |
|---|---|---|---|
| Sign-up and first role | Work email required (personal email cannot log in). Paste a job description or a few sentences, or bulk-import roles by giving a careers page URL. Setup "usually under 10 minutes". | OBSERVED | https://www.jackandjill.ai/docs/getting-started |
| Hiring brief | Built from your text, company research (stage, stack, who thrives) and calibration questions. Contains role summary, calibration candidates, a rubric of evaluation criteria with per-criterion scores, a custom search pipeline, signals and anti-signals, and comp/logistics including visa sponsorship. Version history with restore. | OBSERVED | https://www.jackandjill.ai/docs/hiring-brief |
| Candidate search | Searches Jack's opted-in network continuously. Overall fit shown as a label ("Excellent", "Good") that is Jill's recommendation, not an average of criterion scores. Page does not say how many candidates a search returns. | OBSERVED | https://www.jackandjill.ai/docs/search-and-candidate-discovery |
| Per-role LLM "gates" | Each role gets a custom pipeline of sequential LLM judgement gates (cheap cuts on location, visa, function first; harder judgements later), one LLM call per candidate per gate in parallel, gates testable against known reference candidates ("dye test"), prompts visible in the UI. Protected characteristics stripped before any gate. | CLAIMED | https://www.jackandjill.ai/blog/ai-sourcing-is-broken-by-design |
| Public Profiles | Optional outbound pool of public LinkedIn-style profiles via data partners, scored against the brief; no warm intro, you contact them yourself; no success fee on those hires. | OBSERVED | https://www.jackandjill.ai/docs/who-is-jill |
| Signals on candidates | "Recently started" badge, "Saved" and "Reached out" flags, "In your ATS" label and filter (Ashby, matched by email and LinkedIn). | OBSERVED | https://www.jackandjill.ai/docs/search-and-candidate-discovery |
| Learning from feedback | Chat with Jill, save or pass (passing can include a note), share a reference profile; notes are read by Jill. | OBSERVED | https://www.jackandjill.ai/docs/pipeline-management |
| Request Intro and pitch | One click "Request Intro". Jill briefs the candidate's Jack, who messages the candidate (email or WhatsApp) using the role "Pitch". Candidates only ever see the pitch, never the brief. Optional scheduling link (for example Calendly) included in the intro email. | OBSERVED | https://www.jackandjill.ai/docs/introductions |
| Pipeline | Four stages: Saved, Intro requested, Intro made, Archived; notes shared or private; archive or hire from any stage after intro made. | OBSERVED | https://www.jackandjill.ai/docs/pipeline-management |
| Ways to talk to Jill | Chat per role, a per-role email address, a daily review with updates by email or Slack. Voice with Jill is not mentioned in the docs; the careers page says Jill "conducts first-pass screening calls". | OBSERVED (docs), CLAIMED (screening calls) | https://www.jackandjill.ai/docs/working-with-jill , https://jobs.ashbyhq.com/jack-jill/fac9804c-afa7-468b-ab29-a1e1bd7ed68f |
| Role settings | Notifications, intro email recipients and scheduling link, promotion (social channels, anonymise role, allow top candidates to request intros), team visibility and private roles, integrations. | OBSERVED | https://www.jackandjill.ai/docs/working-with-jill |
| Slack | Per-role private channel (can be auto-created) for updates and candidate activity. Docs do not say you can act from Slack, though a reviewer says you can brief from Slack. | OBSERVED (docs), REPORTED | https://www.jackandjill.ai/docs/slack-integration , https://thecognitive.io/reviews/jack-and-jill |
| ATS sync | Ashby (two-way), Workable, BambooHR, Pinpoint, Personio, Teamtailor live; Lever listed; Greenhouse "not live, pending partner review"; Custom ATS API in beta, enabled per account by the team. | OBSERVED | https://www.jackandjill.ai/docs |
| Skills and Routines (new, 30 Nov 2026) | Jill rebuilt (claimed 5x faster) with connectors to ATS, Slack, Granola, Notion, Gmail, Google Calendar, Confluence, Read AI and Metaview; "Skills" define a task, "Routines" schedule it (market mapping, comp checks, Friday hiring summary, daily interview-prep briefing, search refinement from meeting notes, closing prep). | CLAIMED | https://www.jackandjill.ai/blog/next-generation-of-jill , https://www.jackandjill.ai/jill/skills-marketplace |
| Company Insights | Context per candidate employer: headcount and funding while they were there, tenure percentile, talent flow. Data vendors not named. | CLAIMED | https://www.jackandjill.ai/blog/company-insights |
| Hiring memory | "Doesn't start from scratch on every role; gets sharper over time." | CLAIMED | https://www.jackandjill.ai/jill |
| Teams and private roles | Join your team automatically or by admin approval; collaborator access; private roles. | OBSERVED (docs index) | https://www.jackandjill.ai/docs |
| Fairness | Monthly third-party audits by Warden AI of "AI Candidate Matching": latest 4 Nov 2026 on a sample of 76,860, 102 checks all rated Clear. Metrics, thresholds and methods not shown. | OBSERVED (badge page) | https://trust.warden-ai.com/jackandjill/ai-candidate-matching |
| Inbound applicant review and referrals | Careers pages say Jill also reviews inbound applicants and, per a vendor blog, looks for referrals in your team's connections. | CLAIMED | https://jobs.ashbyhq.com/jack-jill/c574ad4c-67b5-453d-a4e3-8baa02ddd1d3 , https://www.jackandjill.ai/blog/jack-jill-ai-review-what-candidates-and-companies-say |

---

## 3. Journeys as far as public sources show

### Candidate journey
1. Land on a role page, a ranking page, a salary/negotiation/mock-interview page, TikTok/Instagram content or a testimonial; every page funnels to "Talk to Jack" (OBSERVED). Roles on jackandjill.ai have no apply form; the action is sign up with the role attached.
2. Sign up at app.jackandjill.ai (sign-in page offers "Hire with Jill" or "Find a job with Jack"; the owner's earlier session saw that). The privacy policy lists first name, last name, email, phone, CV and LinkedIn profile as collected data. A blog says LinkedIn comes in via OAuth (not scraping) plus a CV and a phone number (OBSERVED/CLAIMED).
3. Intake conversation, 10 to 20 minutes, voice or text (OBSERVED, REPORTED).
4. Within about ten minutes see matches; answer yes/no; Jack adapts (CLAIMED).
5. Optional free tools: mock interview, salary benchmark and negotiation, career clarity, SuperApply, job tracker (OBSERVED).
6. Jack keeps working in the background; roles and intros arrive by email or WhatsApp, and chat continues in the app (CLAIMED, REPORTED).
7. An employer using Jill requests an intro; Jack presents the role pitch and asks yes/no; on yes Jill emails both sides; the company runs its own interviews; no interview or offer is guaranteed (OBSERVED).
8. If you sign with that employer you must tell Jack & Jill within 30 days (OBSERVED in Job Seeker terms).
9. Delete account from dashboard (Manage account, Settings) or by email; some data retained up to 2 years for legal reasons (OBSERVED).

### Employer journey
1. Landing at /jill, a case study, a Slack/ATS partner, or an investor or advisor introduction (docs say investors can introduce portfolio companies) (OBSERVED).
2. Sign up with work email; join an existing company team if the domain matches (OBSERVED).
3. Add Role: paste a JD, or bulk-import from the careers page; Jill researches the company and asks calibration questions (stage, essentials vs nice-to-have, reference profiles) (OBSERVED).
4. A brief and rubric are created and shown; edit by chat; version history (OBSERVED).
5. Within minutes a shortlist appears on the Candidates tab with fit labels, per-criterion scores, why each person was chosen and things to verify (OBSERVED).
6. Save, pass (with a note) or Request Intro. Optionally write the candidate Pitch and set the scheduling link (OBSERVED).
7. Jill sends the intro request through the candidate's Jack; on yes you get a joint intro email; on no you get a decline note and the candidate goes to Archive (OBSERVED).
8. Pipeline and ATS stay in sync; Jill reviews the role daily and reports by chat, email or Slack (OBSERVED).
9. Pay 10 percent of first-year salary on a hire (see section 4). Hiring someone already in your pipeline within six months before the intro is fee-free if disclosed (OBSERVED in docs FAQ).
10. Optional promotion of the role on social channels, with anonymising and an option for top candidates to request intros (OBSERVED).

Not visible without an account (see section 9): exact screens, the candidate card layout, how Jill phrases calibration questions, how fit labels are displayed, billing and agreement screens.

---

## 4. Business model, pricing, supply and channels

**Pricing (OBSERVED, https://www.jackandjill.ai/pricing):**
- Candidates: free; no card; no contract.
- Companies: free to start; 10 percent of first-year salary only when Jill makes a hire. Contractors: 10 percent of total compensation over 12 months. Full refund if the hire leaves or is dismissed in the first 3 months. No fee if Jill introduces someone you were already talking to. No subscription, retainer or minimum commitment. Docs add that terms sit in a commercial agreement and that Public Profile hires carry no fee.
- Third-party recruiters and agencies are not the target customer (docs FAQ).
- Press confirms a success-commission model (TechCrunch, Oct 2025). One reviewer notes a flat percentage may under-price senior or hard-to-fill roles (REPORTED, competitor-authored): https://www.paraform.com/insights/jack-and-jill-app-review

**Funding and size (REPORTED/CLAIMED):** $20M seed in Oct 2025 led by Creandum; $40M Series A on 15 Sep 2026 led by Air Street Capital with Madrona and Antler new and Creandum, Ada Ventures, Entrepreneurs First, Expedite Capital, Repeat.vc returning (TNW). Totals about $60M. Founders: Matt Wilson (CEO, previously Omnipresent, exited to Deel) and Saaras Mehan (CTO, previously Kular). Team roughly 25 to 30 people, 17 ex-founders, in person five days a week in Shoreditch with a San Francisco office (OBSERVED on careers pages and About). Sources: https://thenextweb.com/news/jack-and-jill-40m-series-a , https://www.jackandjill.ai/about-us

**How they get supply, per public statements:**
- Employers (demand): inbound plus account expansion. A GTM job post says roughly 85 percent of opportunities come from inbound demand and existing customers and 15 percent from outbound, and that they hire recruiters into sales to grow customers (OBSERVED: https://jobs.ashbyhq.com/jack-jill/0571f788-720a-44ee-a9a3-c9e6491ac79d). Investor and advisor introductions to portfolio companies (OBSERVED, docs FAQ). Their own hiring runs through Jack and Jill (OBSERVED: "Go and speak to Jack").
- Roles for candidates (jobs supply): employers' roles via Jill (including bulk import from a careers page and public role pages), plus a general job firehose: about 15 million job posts read a day, bought from about 25 data providers plus their own collection, now consolidated on Databricks. The Head of Data post admits about a fifth of ingested posts are duplicates, fewer than one in four carry a salary, and only half of known companies have funding data (OBSERVED: https://jobs.ashbyhq.com/jack-jill/de153b90-a45a-45dc-89cd-bcfa612e12e0). That is direct, first-party corroboration of the stale/duplicate complaints in section 6.
- Candidates (people supply): free tools as lead magnets (negotiation, mock interview, career clarity, SuperApply), role and salary pages as SEO landing pages, daily demand rankings, TikTok/Instagram/X/LinkedIn presence (footer links and a job post saying testimonials appear "On TikTok"). The CEO's own claim is the network grew about tenfold in the year to about 350,000 (REPORTED, TNW). Acquisition channel mix is INFERRED; no source states it.
- Company data: "Company Insights" and about 50 hosted company pages are built from public sources (CLAIMED, llms.txt).

**Channels:** voice (browser/app call), in-app chat, dictation, email (per-role mailboxes for Jill; intro mail), WhatsApp (candidate outreach), Slack (employer updates), ATS connectors, public web pages. No dedicated mobile app found; an app-store search returned only unrelated apps with similar names. No phone number for inbound calls is documented.

**Scale numbers disagree across their own pages (CLAIMED):** candidates 350,000 (Sep 2026 press) / 380,000 (Series A blog) / 400,000+ (job posts, state-of-hiring) / about 450,000 (site counters). Companies "5,000+" (blog) / 6,915 (About) / about 2,000 hiring teams and 2,000+ paying customers (Head of Data and Founding Engineer posts). About 25,000 interviews arranged and 5,000 a month (TNW); hires not disclosed. Treat all as marketing figures.

---

## 5. Likely architecture (INFERENCE; evidence cited per line)

I cannot see their backend. This is a best reconstruction from public evidence. Confidence per line.

| Layer | What the evidence says | Label | Confidence |
|---|---|---|---|
| Web | Next.js + TypeScript front end, Python (FastAPI) services, PostgreSQL; "stack agnostic" otherwise. Marketing pages are served by Next.js (image URLs on the public page). | OBSERVED (job post lists the stack: https://jobs.ashbyhq.com/jack-jill/fac9804c-afa7-468b-ab29-a1e1bd7ed68f) | High |
| Auth and accounts | Separate sign-in for candidates and companies; companies auto-join by email domain; a security firm says Clerk handles auth (inferred from a test-mode keyword) with Google/Microsoft SSO for companies. | REPORTED (https://www.cio.com/article/4143386/jack-jill-went-up-the-hill-and-an-ai-tried-to-hack-them.html , https://codewall.ai/blog/ai-vs-ai-how-our-ai-agent-hacked-a-20m-funded-ai-recruiter) | Medium-low |
| Voice | Cascaded pipeline: streaming speech-to-text, then an LLM, then text-to-speech (not speech-to-speech). Speech recognition and end-of-turn detection come from Reson8 through a LiveKit plugin, with adaptive pacing per speaker so slow, pause-heavy speakers are not cut off. Reson8 reports half the turns per call, about 50 percent longer utterances, lower word error, a 15-day rollout, audio not retained, GPUs in the Netherlands. LLM and TTS vendors are not named anywhere I found. | REPORTED (vendor case study) | Medium |
| Agent runtime | Two agent products. Jack holds long-running per-user memory in a structured profile updated from chat, voice, WhatsApp and email. Jill builds a per-role brief and a role-specific pipeline of LLM judgement gates run in parallel per candidate. The founding-AI-engineer search result and the blog mention LLM orchestration, but vendors and frameworks are unnamed. A founder interview (Sep 2025) reportedly describes three layers (conversation, knowledge, matching) with enrichment of candidate history from company data; I could not open the original, so this is unconfirmed. | CLAIMED (blog); INFERRED (shape) | Medium |
| Matching | Not keyword search by their account. Early gates are hard filters (location, visa, function), later gates are LLM judgements on evidence. Output is a label (Excellent/Strong/Good) plus per-criterion scores, not a percent. Consumer-facing cards show percents. | CLAIMED, OBSERVED (docs on labels) | Medium |
| Data platform | About 25 purchased providers plus own collection, 15M job posts a day, consolidated on Databricks "this month" (Dec 2026 post); duplicates and missing salary/funding fields are acknowledged problems. Candidate identity from LinkedIn OAuth, CV and phone, enriched from "verified" sources; Public Profiles via data partners. | OBSERVED (job post), CLAIMED (blog) | Medium-high |
| Integrations | ATS adapters (Ashby two-way, Workable, BambooHR, Pinpoint, Personio, Teamtailor, Lever; Greenhouse pending; Custom ATS: customer hosts a small API Jill calls). Slack app. New connector layer for Granola, Notion, Gmail, Google Calendar, Confluence, Read AI, Metaview with Skills (task definitions) and Routines (schedules). Cold-start imports pull existing ATS candidates and match by email and LinkedIn URL. | OBSERVED / CLAIMED | High for the list, low for internals |
| Messaging | Email (transactional intro mail, per-role mailboxes) and WhatsApp (likely a Business API) for candidate outreach. | CLAIMED, REPORTED | Medium |
| Analytics and tracking | Google Analytics and PostHog (including session recording) are the only third-party processors the privacy policy names. Public pages also show Mux video thumbnails and logo.dev logo images. | OBSERVED | High |
| Hosting and models | Not named. Privacy policy says AI and hosting providers "may be based outside the UK/EEA" with safeguards. | OBSERVED | Gap |
| Fairness and trust | Protected attributes removed before gates (claim); monthly Warden AI audit of the matching feature; policy says matchmaking is automated but sourcing is not an automated decision, with human review on request (the policy is internally inconsistent on this and shows two effective dates, 14 Jul and 10 Aug 2026). | OBSERVED | High for what the page says |
| Engineering practice | "Most of our code gets written" with coding agents (Head of Data post). Team of about 30, founder-heavy. | OBSERVED | High |
| Security posture | A security firm (CodeWall) reports a March 2026 red-team test chaining four low-severity bugs (an unrestricted URL fetcher in a CV tool, a leftover test-login mode, an onboarding endpoint that did not check roles, missing email-domain ownership checks) to reach company admin and read other organisations' recruiting data, plus an unauthenticated voice session path; about 220 endpoints and API docs were retrievable. It says the founder replied within an hour and fixes followed in hours. The same account says Jack resisted prompt injection but accepted a false "president" premise politely. All of this is the tester's account. | REPORTED (CodeWall's own claims) | Low-medium |

How this maps to Humpty: their shape (two agents, per-role LLM gates, consent-gated intros, cascaded voice with a good turn detector, ATS and Slack adapters) is reproducible with open parts. What cannot be reproduced by code is the 25-provider job data deal, the 5,000+ employer base and the named LLM quality; those are the moat.

---

## 6. What users praise and complain about

Sources: Trustpilot (3.9/5, about 240 reviews, 59 percent 5-star, 19 percent 1-star; company says it replies to about 23 percent of negative reviews): https://uk.trustpilot.com/review/jackandjill.ai ; the one-star pages (https://uk.trustpilot.com/review/jackandjill.ai?page=2&stars=1); review sites (competitor-authored or secondhand, flagged); testimonials on their own site are curated and excluded from the praise count. I found no Reddit, Hacker News or Product Hunt threads (the search tool could not reach Reddit; the other two returned nothing), no G2/Capterra entry and no independent employer-side review.

**Praise**
- Free, easy and conversational; "no CV rewrite" onboarding (Trustpilot).
- Surfaces roles people had not found elsewhere; tailored matches for some (Trustpilot).
- Mock interviews and coaching singled out repeatedly as the best part (Trustpilot).
- Warm intros to hiring managers, sometimes via WhatsApp, with quick scheduling; a small number credit it with a job (Trustpilot).
- Employers (curated testimonials, CLAIMED): fast shortlists, strong candidates, about 50 percent response to outreach, Slack workflow.

**Complaints**
- Poor, stale, duplicated or wrong-country matches; roles that are already filled or reappear after you applied (Trustpilot; competitor reviews agree). First-party data corroborates the cause (section 4).
- Invented or non-existent roles and "hallucinated" intros; one reviewer says the agent made up an intro to a founder. Company replies acknowledged hallucination in at least one case (REPORTED).
- Promised intros, calls or follow-up that never happen; no human support (about 6 of 20 one-star reviews on the page I read).
- Forgets context between WhatsApp, in-app chat and email; struggles with multiple search criteria; profile "forgotten" after cutoffs (Trustpilot).
- Reliability: freezes, crashes, a CV check that corrupted a file, failed ID/verification, a daily message/vacancy cap (company says generous), audio glitches blocking intake (Trustpilot; ai-review blog).
- Voice/chat feel: circular questions, parroting, over-flattering tone; some prefer a human (Trustpilot).
- Outcomes: reports of hundreds of matches and no interviews over months; "just LinkedIn jobs" (Trustpilot).
- Trust: a few reviewers call it a scam or a data-collection exercise; the company disputes this. A security firm's public disclosure (March 2026) adds a data-handling worry (REPORTED, tester's claims).
- Employer side: no independent evidence. A competitor review says the model depends on candidates self-selecting into Jack, misses passive talent outside the network, and under-serves niche, senior or compliance-heavy searches; treat as a sales argument.

---

## 7. Gap matrix versus Humpty

HAS = built and exercised in this repo, PARTIAL = built but thinner or untested, MISSING = not in the repo. Evidence is a file or feature in `D:\humpty-dumpty`. Only what I could see in the code and README; I did not run the app for this document.

| Jack & Jill capability | Humpty | Evidence / note |
|---|---|---|
| Intake by text chat building a live profile | HAS | `server/src/brain/profile.ts`, `web/src/components/AgentChatPanel.tsx`; README "voice/text interview" |
| Intake by voice with barge-in | PARTIAL | `web/src/voice/*` (Silero VAD, Whisper, Kokoro, streamed sentences); README says live mic in the real chat was never tested |
| Good end-of-turn detection, adaptive per speaker | PARTIAL | `web/src/voice/turnDetector.ts` is a heuristic behind an `EndpointingPolicy`; no trained model, no per-speaker pacing |
| CV/LinkedIn import | PARTIAL | `server/src/cv.ts`, `web/src/pages/humpty/CvImport.tsx` (paste text, preview, never stored); no file upload, no LinkedIn OAuth |
| Daily scan of a huge job firehose | PARTIAL | `server/src/ingest.ts` (Remotive, Arbeitnow, Jobicy, Greenhouse/Lever/Ashby boards you name); one real fetch gave 72 postings, versus claimed 15M a day from ~25 providers |
| Job dedupe, freshness and liveness checks | PARTIAL | feeds remove postings that leave a feed (README); no explicit duplicate or expired-listing detection found |
| Match score with reasons and gaps | HAS | `server/src/matching.ts`, `server/src/feed.ts` ("Humpty's take"), tests in `matching.test.ts` |
| Yes/no feedback sharpening ranking | HAS | `/jobs/:id/vote`, `job_votes` table in `server/src/db.ts` |
| Pay shown honestly, estimate labelled | HAS | `server/src/feed.ts`, README (needs 3+ comparable postings) |
| Right-to-work / visa filter | HAS | `applyVisaFilter` in `server/src/feed.ts`; wording-based only |
| Consent-gated intros, details only after yes | HAS | `server/src/services.ts`, `/intros/:id/decide`; demo candidates are simulated |
| Intro delivered by email | HAS | `server/src/mailer.ts` (SMTP, outbox, retries); untested against a real provider |
| Intro delivered by WhatsApp | MISSING | no WhatsApp or messaging adapter anywhere |
| Cross-channel memory (voice, chat, email, WhatsApp) | PARTIAL | one profile and chat history in `candidates.profile`; no other channels, so the question does not arise |
| Mock interviews with feedback | PARTIAL | `server/src/mock.ts`, `/mock/question`, `/mock/feedback`; text, skill and job aware; voice mock not verified |
| Salary benchmark | PARTIAL | `/salary`, `salaryBenchmark` in `services.ts` from the local corpus; directional only |
| Salary negotiation plan and rehearsal | MISSING | no negotiation code found |
| Career clarity coaching | MISSING | nothing found |
| Application feedback (SuperApply-style) | MISSING | nothing found |
| Job tracker | HAS | `tracker` table, `/tracker`, `web/src/pages/humpty/tabs.tsx` |
| Visibility controls (open/selective/hidden) | PARTIAL | `network_opt_in` boolean in `db.ts`; no selective mode, no per-company blocklist |
| Account export and delete | HAS | `/me/export`, hard delete in `server/src/routes/account.ts` |
| Brief by chat or pasted JD | HAS | `server/src/brain/brief.ts`, `/chat`, README |
| Company research feeding the brief | MISSING | no company enrichment; README says no funding/growth data |
| Calibration with reference profiles | MISSING | no reference-candidate flow |
| Rubric criteria, weights, version history, restore | HAS | `brief_versions` table, `/roles/:id/brief/versions` and `/restore` |
| Shortlist with fit labels and per-criterion evidence | HAS | `shared/types.ts` (`CriterionScore.evidence`), `web/src/pages/dumpty/Shortlist.tsx` |
| Per-role LLM judgement gates | MISSING | matching is deterministic weighted scoring (`matching.ts`), not an LLM pipeline |
| Learn from save/pass and notes | PARTIAL | `feedback` table and save/pass in routes; no free-text pass notes feeding ranking found |
| Request intro plus role pitch | HAS | `/roles/:id/candidates/:cid/intro`, pitch fields in `hiring.ts`/`db.ts` |
| Scheduling link in intro email | MISSING | no calendar or scheduling-link support |
| Pipeline stages and archive | HAS | `pipeline` table, `/roles/:id/pipeline`, README "pipeline board" |
| Employer lists a role, candidates apply (consent on apply) | HAS | `server/src/routes/explore.ts` apply route, README "Employers can list a role" |
| Teams, shared access, private roles | MISSING | one owner per role; no member model |
| ATS two-way sync | MISSING | only ingest of public boards; `docs/ARCHITECTURE.md` mentions an inbound `POST /api/ats/candidates` but I found no such route in `server/src` (doc/code mismatch) |
| Outbound webhooks | HAS | `/webhooks`, HMAC-signed deliveries in `server/src/services.ts` |
| Slack | PARTIAL | one incoming-webhook notifier (`HD_SLACK_WEBHOOK`); no Slack app, no per-role channels |
| Daily digests and role review | PARTIAL | `runCandidateDigest`, role digest in `services.ts`, scheduler; email/outbox only |
| Public Profiles outbound pool | MISSING | not built, and the legal basis is the hard part |
| Skills, Routines, workspace connectors | MISSING | `skills.ts` is a skill taxonomy for matching, not this feature |
| Company Insights, market mapping | MISSING | no data source |
| Pay reality check for a role | HAS | `payCheck` in `server/src/hiring.ts` (needs 3+ peers) |
| Inbound applicant screening, screening calls | MISSING | candidates apply with Humpty but no automated first screen or call |
| Bias controls | PARTIAL | blind mode, fairness report, matcher never reads names (README); no external audit |
| Anonymised role, role promotion | MISSING | no anonymise toggle; no social promotion |
| Public SEO/ranking pages (demand index, role guides) | MISSING | docs page only; landing is a marketing hero |
| Voice recording policy | HAS (privacy plus) | voice processed in the browser; nothing recorded server side |
| Hosted, always-on service with real model, real employers, real users | MISSING | README "Honest limits": synthetic seed data, single-process SQLite, no hosted instance |
| Billing (success fee, refund) | MISSING | not applicable to an open-source tool, but it shapes employer incentives |

---

## 8. Top 15 things Humpty should build or change to win

Ranked by how much each would move a sceptical user to switch. The honest top item is not a feature: nobody leaves a live service for a local app.

1. **A free hosted instance with a real model and working voice.** Without a URL anyone can open and a model that holds a good 10 minute conversation, nothing else is seen; this is the entry ticket.
2. **Real employers with real open roles, in volume.** Intros only matter if a hiring manager is on the other end; ship company claim, careers-page bulk import (Jill has this) and a Greenhouse/Lever/Ashby board connector as the seed, plus an "invite your own applicants" path.
3. **Job honesty: dedupe, liveness, provenance.** Their loudest complaint (stale, duplicate, invented roles, confirmed by their own data lead) is Humpty's easiest win: link each role to its live source, verify it is still open, drop duplicates, mark "stated" vs "estimated" pay, never generate a role.
4. **Voice that does not interrupt and does not fail.** Replace the heuristic with a trained end-of-turn model, add per-speaker pacing and a seamless text fallback; their own vendor case study shows turn detection is what lets people talk long enough to build a rich profile.
5. **Visible, editable memory.** A "what Humpty knows and where it learned it" panel fixes the forgetting and cross-channel complaints and the "AI scraped me" suspicion at once.
6. **Publish real outcomes.** Show every user their funnel (matches, intros requested, accepted, interviews) and publish aggregate hire-rate; they publish interviews arranged but no hires, so honesty here is a wedge against marketing numbers.
7. **Reply-by-email and a second channel.** Yes/no intros by one-click email link first, then Telegram or WhatsApp; their candidates live in WhatsApp and email, and consent only works if it is easy to give.
8. **Privacy as a feature, with candidate-set visibility.** Open/selective/hidden, per-company blocklist, local voice processing, no recording, one-click full export and delete with confirmation; counters the recurring data-mining accusation and the March 2026 disclosure.
9. **Close the coaching gap.** Add salary negotiation planning and rehearsal, career clarity, and a SuperApply-style application check, since the free coaching suite is why many candidates sign up and stay.
10. **ATS sync and a real Slack app for employers.** Two-way Ashby, Greenhouse and Lever plus a Slack app with per-role channels and intro scheduling links; employers adopt where their pipeline already lives.
11. **Calibration and company research in the brief.** Reference profiles, company stage and stack pulled from the site and public postings, and visible rationale; it makes the first shortlist feel like it understood the role.
12. **Transparent LLM gates with a test harness.** Per-criterion LLM judgements with visible prompts, reference-candidate "dye tests" and published eval results, while keeping the deterministic score as a fallback; better than their opaque labels and credible for audit.
13. **Teams, permissions and private roles.** Hiring is multi-person; shared notes, private roles and an owner model are table stakes for any company with more than one hiring manager.
14. **Public market pages that feed the product.** Salary benchmarks and a daily demand index drawn from the open job corpus, each with "talk to Humpty" as the only action, to give candidates a reason to arrive.
15. **Employer inbound screening and a first-pass screen call.** Let Dumpty review applicants and run an optional recorded-with-consent voice screen, which closes the loop employers actually pay for.

---

## 9. Needs a signed-in walkthrough

For the owner to look at while signed in (I did not and will not sign in). Already covered by the owner's earlier session and not repeated here: candidate home, explore/inbox, tracker, one role detail.

**Candidate (Jack)**
- Sign-up: which permissions and data are asked (LinkedIn connect, phone number, microphone, notification opt-ins) and in what order.
- The first conversation: voice versus text choice, how it opens, how long before matches show, what it asks about visa, pay, dealbreakers, whether it can be paused and resumed.
- First matches screen: exact card fields (percent, reasons, gaps, pay, source link), the yes/no/more-like-this controls and whether declines ask for a reason.
- Daily or weekly limit messages (the "usage cap" complaint) and what "expired" or duplicate roles look like.
- How a role is flagged as one of Jill's employers (warm intro available) versus a scraped listing.
- Mock interview: voice session length, feedback format, per-role tailoring, any score shown.
- Salary negotiation screen, career clarity output, SuperApply output and how fit is explained.
- Settings: visibility (open/selective/hidden), notification channels, WhatsApp opt-in text, export and delete, what "memory" shows.
- An intro request as the candidate receives it by email and WhatsApp (pitch wording, accept/decline buttons, what is disclosed).
- The profile page: editable? downloadable? what employers see after yes.

**Employer (Jill)**
- Sign-up (work email only), team join, and the first-role flow: paste JD versus bulk import, what questions Jill asks in calibration, how reference profiles are provided.
- The brief tab: rubric layout, signals and anti-signals, version history, and the visible per-role pipeline prompts.
- Candidates tab: fit-label layout, per-criterion scores, "why chosen" and "to verify" text, Company Insights panel, Public Profiles search and what is shown for non-Jack people.
- Request Intro flow and the Pitch tab, scheduling link, intro email as the employer sees it, decline email.
- Pipeline and Archive views, notes visibility, pass note box.
- Inbox, daily updates, Configure Role tabs (General, Notifications, Intro emails, Promotion, Team, Integrations).
- Slack and ATS connect screens, the "In your ATS" filter, Skills and Routines UI, connectors list.
- Billing and agreement screens: how the 10 percent fee, refund window and "already in conversation" disclosure are surfaced.
- Whether Jill screening calls exist in the product and how they are consented to.

---

## Limits of this research

- Reddit could not be searched with the available tool; no Hacker News, Product Hunt or G2/Capterra material surfaced. LinkedIn and X posts were not found by search. Treat the sentiment section as Trustpilot-led plus competitor and affiliate review sites.
- Trustpilot: read the first page and one page of one-star reviews, not all ~240 reviews.
- Status page, press kit, Greenhouse/Lever integration pages, Warden AI compliance reports, the Bias Report and a 2025 founder interview (404 for me) were not read.
- Vendor case studies (Reson8) and security-firm write-ups (CodeWall) are one-sided; no company confirmation of either was found.
- Their own numbers conflict (see section 4); I have not picked a winner.
- Humpty evidence comes from reading the repo and README, not from running it for this document.
