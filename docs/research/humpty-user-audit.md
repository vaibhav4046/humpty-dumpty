# Humpty & Dumpty: first-time user audit

Date: 2026-12-04. Tester: an impatient, sceptical first-time user, one candidate (fictional "Marisol Quennell", senior frontend, Leeds) and one employer (fictional "Odalys Brennock", Thistlefold Labs) in separate browser contexts, plus a second candidate for confirmation runs ("Tobias Ferreira-Wade", data engineer, Bristol).

Test conditions, so you can weigh the results:
- Fresh production build (`npm run build`), server on port 8794, empty temp data dir, `HD_LLM=off`, `HD_LIVE_JOBS=off`. So: no AI model (built-in rules brain only) and no live job feeds. Anything about "the chat feels scripted" or "the job board is tiny" is partly caused by those two settings. I note where.
- The Playwright MCP tools were locked by another process ("Browser is already in use"), so I drove headless Chromium with the Playwright library from Node scripts instead (same engine, not the Claude browser pane). No audio, TTS, microphone or "Talk to Humpty" was ever used. Text only.
- No source file was edited. Screenshots are in `D:\humpty-dumpty\docs\research\screens\`.
- "Confirmed" means reproduced at least twice (two accounts, two inputs, or two separate runs). Anything else is marked UNCONFIRMED.

---

## 1. Verdict in plain words

The idea lands in ten seconds and the product is fast, honest in tone and unusually transparent (every match shows reasons, pay is labelled stated vs estimated, "rule-based feedback" is admitted, the consent loop genuinely works end to end). But I would not move my career onto it today, and I would not recommend it to a friend over Jack & Jill, for four reasons that are all about trust, not looks:

1. **It mis-hears me and I cannot fix it.** I typed "I do not want to relocate" and the profile now says my goal is "relocate". There is no edit button anywhere on the profile and correcting it in chat does nothing. The CV import silently drops the things hiring managers care about (accessibility, Airflow, dbt, "led a team of four") and invents skills I never wrote.
2. **The matching does not rank well enough to trust.** A 9-year senior is offered a Junior role at "Good 61%". The employer's shortlist puts a junior in Dublin and a Full-Stack in New York above a Leeds senior who ticks the key criteria. All 15 shortlisted candidates were "Partial".
3. **Nothing tells me anything has happened.** The consent request lives only in an in-app "Outbox" (no email unless the owner configured SMTP). The Home page, the Intros tab and the nav show no badge. The "be found" switch is off by default and hidden on the Chat tab.
4. **The marketplace feels empty and fake.** 15 roles from fictional companies, a footer on every page saying "Fictional demo data", 96 demo candidates with repeated surnames that say "yes" to intros within seconds, and a raw "Source: seed" label. A real person has nothing real to apply to (with live feeds off, as tested).

The good news: nearly all of this is fixable in the extraction layer and a few UI additions, not a redesign. Speed is excellent (API calls 3 to 16 ms, landing LCP about 1.1 s, 459 KB).

---

## 2. First-run timeline (measured)

Times are from scripted runs, so they exclude human typing/thinking. API response times were measured directly in the page: 3 to 16 ms.

| Step | What happened | Time / clicks |
|---|---|---|
| Land on `/` as a stranger | Headline "Put your career back together again", two clear CTAs (I'm looking for a job / I'm hiring), a worked example card, MIT badge. Clear in under 10 s what it is. Why switch from Jack & Jill is not stated anywhere on the page. "LOG IN" is invisible (see P10). | load 1.66 s, LCP 1.09 s, 7 requests, 459 KB |
| Choose candidate | 1 click | 0.2 s |
| Sign up | name, email, password (8 chars min), 1 click. No terms, no privacy notice, no verification step. | 1.4 s |
| Land in the app | Lands on the **Chat** tab at 0% profile; no welcome, no tour, no explanation of the 7 tabs. A CV paste box is on the right. | - |
| CV paste, Preview | paste + 1 click | 1.6 s |
| Add to profile | 1 click, jumps to Home with "18 new for you" | 1.6 s |
| **Landing to first job matches (CV route)** | 1 CTA click + 1 create-account click + paste + Preview + Add = **4 clicks, 1 paste, 3 fields**. This is a genuinely fast first result. | about 25 s scripted |
| Finish onboarding by chat (no CV) | 6 turns: role+location, years, skills, "what would make a move worth it", pay, dealbreakers, openness. Each reply 0.65 to 0.95 s. Profile hits 100% after about 7 messages. | about 3 min human |
| Browse Explore, open a role | Top matches rail, Most recent list, role pane with "Humpty's take". No search, no filters except visa. | 1 click per role |
| Track role / Pass | no confirmation either way (P11) | 1 click |
| Mock interview | 1 question at a time, feedback after Get feedback | 1.6 s |
| Salary | median from 4 postings, honestly labelled "directional" | 1 click |
| Employer sign up | 3 fields + 1 click, lands on `/dumpty` with a role form | 1.2 s |
| Create role + brief (paste JD) | role form 1 click, JD paste 1 click, then 3 form answers (3 clicks) to reach 100% | about 15 s scripted |
| Candidates tab | 15 to 16 candidates, all "Partial" | 1 click |
| Request intro | 1 click on candidate card | 1.6 s |
| Candidate consent | Intros tab, Yes, introduce me (2 clicks). There was no signal on Home or nav that it existed. | - |
| Employer sees contact | In the employer's Outbox (email, skills, contact) and Pipeline "Intro made". Loop complete. | - |
| **Employer loop total** | about 10 clicks from signup to intro request; candidate 2 clicks to accept | - |

Mobile (390 px): landing and every app screen load without horizontal overflow (scrollWidth 390), but see P17.

---

## 3. Top 20 problems, ranked

Severity key: **BLOCKS** = likely to stop someone switching. **HURTS** = costs trust or time. **POLISH** = small.

### P1. BLOCKS: The profile mis-hears me, inverts meaning, and cannot be corrected
- Repro: sign up as a candidate. In chat send "Remote or hybrid, I do not want to relocate". Open `/api/humpty/profile` or look at the profile card.
- Result: goal "relocate", dealbreaker "no want to relocate", and the summary line says "wants to relocate". Reproduced on two accounts (Marisol and Tobias). There is no edit/remove control on the profile card (checked: none). Replies like "That is wrong, I do NOT want to relocate. Please remove relocate from my goals." and "Never relocating." change nothing (second one just adds "no relocating").
- Expected: negation understood, and an obvious way to edit or delete any profile field.
- Screenshot: `06-chat-after-turns.png`, `07-chat-inorder.png`
- Fix: handle negation in the goal extractor and add inline edit/remove chips on every profile field.

### P2. BLOCKS: CV import drops the best evidence and invents skills, which then wrecks matching
- Repro: paste a CV that lists "Accessibility", "Playwright", "CSS", "Led a team of four", "Mentored three junior engineers" (Marisol) and one listing "Airflow, dbt", "Managed a team of five" (Tobias). Click Preview.
- Result, run 1 (frontend): Accessibility, Playwright, CSS dropped; "JavaScript", "Product Design" and "Testing" added though never written; the second job (Northgate Retail) and education ignored. Run 2 (data): Airflow and dbt dropped, "Data Science" and "Data Engineering" added that the CV never says, Leadership kept but the "led/managed a team" evidence never reaches the profile. Same pattern twice.
- Consequence: the employer's card for Marisol shows "accessibility 0% Little evidence" and "has led or mentored engineers 0%" for a candidate whose CV says exactly that, so she is capped at Partial.
- Expected: skills in the CV appear; nothing is added that is not in the CV; leadership and management evidence is captured.
- Screenshot: `04-cv-preview.png`, `26-emp-candidate-marisol.png`
- Fix: widen the skill vocabulary (accessibility, Airflow, dbt, Playwright), stop inferring unlisted skills, and extract a "leads/mentors N" signal.

### P3. BLOCKS: Match ranking and fit labels are not trustworthy
- Repro (candidate side): complete onboarding as a 9-year senior frontend. Open Explore.
- Result: "Junior Software Engineer, Sunnyside Studio, Good 61%" is in Top matches; "Senior Product Designer" and "Senior Ruby Engineer" are listed as matches at 46% and 42%. Home first showed "Strong 79%" and Explore later "Strong 73%" for the same role (profile had changed in between, so the shift itself is explainable, but the user is given no reason for it).
- Repro (employer side): role "Senior Frontend Engineer", open Candidates.
- Result: the list starts with "Junior Frontend Engineer, Dublin", then "Full-Stack, New York", and the actual senior in Leeds with TypeScript and React evidence is 9th. All 15 are "Partial". The docs explain the cause (a failed must-have caps the fit at Partial, and Dumpty turned all five brief items into must-haves, including a junk sentence), but a user only sees "everyone is Partial and sorted oddly".
- Expected: seniority mismatch hard-demoted, shortlist sorted best-first by a visible score, and at least some Strong/Good fits.
- Screenshot: `08-explore.png`, `24-emp-candidates.png`
- Fix: weight seniority much higher in candidate matching, sort the shortlist by score descending, and do not let one failed criterion cap every candidate.

### P4. BLOCKS: No way to search or filter jobs
- Repro: Explore.
- Result: only a "I need visa sponsorship" checkbox. No keyword search, location, remote/hybrid, salary or seniority filter, no sort. The only navigation is j/k keys and two lists.
- Expected: at minimum keyword + location + remote + min salary.
- Screenshot: `08-explore.png`
- Fix: add a search box and 3 to 4 filter chips above Top matches.

### P5. BLOCKS: "Let hiring agents find me" is off by default, hidden on the Chat tab, and never offered at the end of onboarding
- Repro: finish onboarding. The last bot message is "I have started matching you with roles, so open your matches whenever you like." Open Intros.
- Result: "No introduction requests. Opt in on the Chat tab so hiring agents can find you." The opt-in is a small checkbox under the profile card on the Chat tab. A first-timer reasonably believes they are already being matched (the bot said so), so the employer-facing half of the product silently does nothing for them.
- Expected: the final onboarding message asks "Want employers to find you? (you still approve every intro)" with a button; the Intros empty state links straight to it.
- Screenshot: `11-intros.png`, `25-opt-in.png`
- Fix: make opt-in an explicit last onboarding question and a button in the Intros empty state.

### P6. BLOCKS: The consent request is invisible and under-informed
- Repro: as the employer, request an intro to Marisol. Switch to Marisol and load Home, then look at the nav.
- Result: Home does not mention it (confirmed, no "Thistlefold" or "intro" on the Home page; Home API does not surface it either). The Intros tab shows no count badge. The only signal is an email in the in-app Outbox. When she opens Intros, the card shows only the employer's pitch. It does not show pay (£70k to £85k), location, hybrid vs remote, fit, or exactly what will be shared. Asking someone to say yes with a pitch and nothing else is the weakest point of a consent product.
- Expected: a badge on the Intros tab, a card at the top of Home, and the card showing pay, location, work mode, fit reasons and a "this will be shared" preview.
- Screenshot: `29-cand-intro-inbox.png`, `31-cand-home-with-pending-intro.png`
- Fix: count badge + Home card + role facts and a share-preview on the intro card.

### P7. BLOCKS: All notifications live in an in-app Outbox; a locked-out user is stuck
- Repro: Forgot password for a real account. Check the page, then try to find the link.
- Result: the page says "If that email has an account, a reset link is on its way." The reset link exists only in the Outbox page, which requires being logged in. For a user who forgot their password that is a dead end. The same applies to intro requests (P6). With `HD_SMTP_URL` empty (the default), nobody gets an email.
- UNCONFIRMED on a configured SMTP server (not tested). Behaviour with SMTP off is confirmed.
- Expected: when SMTP is off, the sign-in and forgot pages say so clearly ("This server does not send email. Ask the admin / use Outbox"), or the first-run setup nudges the owner to configure it.
- Screenshot: `16b-forgot-sent.png`, `18-outbox-after-forgot.png`
- Fix: show an honest "email is not configured on this server" notice on forgot-password and in the owner's first run.

### P8. HURTS: Employer sees real names before consent; demo candidates are untagged and say yes instantly
- Repro: employer, Candidates tab.
- Result: full names ("Marisol Quennell") are shown on cards before any consent. The landing page promises "your contact details stay hidden until you say yes" (true for contact, but names and employer are exposed), and Blind mode is an unlabelled checkbox on the Fairness tab, off by default. Separately, 96 demo candidates look identical to real ones. After "Request intro" on "Dev Mbeki", an acceptance arrived within seconds with a `.invalid` email labelled "(simulated demo candidate)" only inside the email. The docs page says this ("answered by a simulated Humpty after a short delay") but the shortlist itself has no marker.
- Expected: a visible "demo" tag on cards, and blind mode on by default (or a clear first-run choice).
- Screenshot: `39-demo-candidate-card.png`, `35-emp-outbox.png`
- Fix: tag demo candidates in the card and default to initials until consent.

### P9. HURTS: The pool feels fake and empty
- Repro: Explore and employer Candidates tab.
- Result: 15 roles at companies like Plaster & Co, Horse & Cart, Crumb AI, Spider Web Security (with live feeds off, as tested; the database says 48 jobs but 15 are shown to this candidate, and I could not tell why). Candidate names repeat: Novak x3 (including two "Lena Novak"), Osei x3, Reyes x2, Mbeki x2. Role pane shows "Source: seed". Every page footer says "Fictional demo data". A real user has nothing real to apply to.
- UNCONFIRMED whether it improves with live feeds on (not tested).
- Screenshot: `08-explore.png`, `24-emp-candidates.png`, `09-role-pane.png`
- Fix: run with live feeds by default for a demo instance, hide the word "seed", and generate more varied demo names.

### P10. HURTS: "LOG IN" is invisible on every public page, in both themes
- Repro: open `/`, `/login`, `/signup` on desktop or mobile, dark or Daylight theme.
- Result: the button text colour is rgb(43, 29, 63), the same as the nav background rgb(43, 29, 63). Confirmed in both themes and at 390 px. Returning users cannot see how to sign in (only "How it works" and START FREE show). The "Switch to Daylight" toggle is also dark purple on dark brick and barely legible.
- Expected: visible, high-contrast Log in.
- Screenshot: `01-home-desktop.png`, `02-signup-candidate.png`, `54-landing-daylight.png`
- Fix: give the nav "Log in" the light-text style used by "How it works".

### P11. HURTS: Track role and Pass give no feedback and cannot be undone
- Repro: Explore, open a role, click Track role (twice, two roles).
- Result: the button still says "TRACK ROLE" after the click and after a second click; the role is saved (Tracker shows it) but nothing in the pane confirms it, and clicking again does nothing visible. PASS removes the role from the list with no undo or toast. In contrast, Apply with Humpty does confirm, but the confirmation is at the bottom of a long pane.
- Screenshot: `50-track-no-feedback.png`, `53-after-pass.png`
- Fix: toggle to "Tracked ✓ (remove)", add an undo toast for Pass.

### P12. HURTS: Pay handling is lossy and over-confident
- Repro: with pay asked, send "I would want at least 70k GBP" (Tobias) and "My salary expectation is 75k" (Marisol). Also send "Around 75000 pounds" (Marisol, twice).
- Result: "75000 pounds" is not recognised (confirmed on both occasions; Humpty says "Thanks for that" and the profile still has no pay) while "75k" works. A max is invented: £70k becomes £70,000 to £84,000 and £75k becomes £75,000 to £90,000 and is shown on the profile as "Pay £75,000 to £90,000" as if I had said it. "at least 70k GBP" is also saved as a goal. The profile reaches 100% "complete" with pay unknown (Marisol was 100% with `salaryMin: null`).
- Expected: common phrasings parsed; invented max labelled as estimate or not stored; completeness requires pay.
- (A "£80,000" test was inconclusive because my shell mangled the pound sign, so that one is UNCONFIRMED.)
- Fix: accept "N pounds / GBP / £N,NNN", do not synthesise a max, count pay in completeness.

### P13. HURTS: Multiple dealbreakers are dropped
- Repro: send "No crypto or gambling companies, no on-call rotas" (Marisol), and "I do not want on-call and I will not work in gambling" (Tobias).
- Result: only the on-call item is stored in both cases; the crypto/gambling exclusions are lost, so gambling roles can still be recommended while the bot says it has the "full picture". Confirmed twice.
- Fix: split on "and/or/,", and store every clause.

### P14. HURTS: Employer brief parsing misses what was said, and answers made in forms are not acknowledged
- Repro: create a role, paste a JD in the Dumpty chat saying "Nice to have GraphQL and Playwright. Based in Leeds or Manchester" (role 1) and "Must have Kubernetes and Terraform. Nice to have Go and Python. London or Leeds" (role 2).
- Result: both times Dumpty replies "I have 1 criteria down" and still asks "What are the must-haves?"; must-have vs nice-to-have is not distinguished (role 1 produced a junk first criterion, "Someone senior with TypeScript and React, strong accessibility instincts, who has led or mentored engineers", plus four must-haves, no nice-to-haves; role 2 shows a single unlabelled criterion). "Leeds or Manchester" kept Manchester only; "London or Leeds" kept London only, so a Leeds candidate is told the Manchester location "is not your preference". Level asked again although title says "Senior" ("senior (assumed)"). After answering the three side forms the chat still shows the old "I have 1 criteria down" message although the brief is at 100%.
- Screenshot: `22-emp-brief-after-jd.png`, `23-emp-brief-complete.png`, `56-emp-second-brief.png`
- Fix: parse "must have/nice to have", support multiple locations, and have the chat acknowledge form answers.

### P15. HURTS: "hybrid" mismatch wording and two-sided fit that disagrees
- Repro: Marisol's remote preference is saved as "hybrid". Open "Senior Frontend Engineer, Plaster & Co, Manchester, hybrid" and the Thistlefold role.
- Result: both say "On-site/hybrid in Manchester, not your preference" and show it as a red mismatch for a user who chose hybrid (confirmed on two different roles). Also the same Marisol/Thistlefold pair is "Strong 70%" on her side and "Partial" on the employer's side with no explanation that the two scores measure different things. "Remote or hybrid" was also collapsed to just "hybrid".
- UNCONFIRMED whether the red note is really a location (Leeds vs Manchester) penalty with misleading wording or a hybrid mis-parse; either way it is mislabelled.
- Fix: say "Manchester is outside your area" vs "hybrid"; explain why the two sides' fit differs.

### P16. HURTS: No way to move people through the pipeline
- Repro: employer, Pipeline tab, after an intro is accepted.
- Result: the board shows Saved / Intro requested / Intro made / Hired / Archived but there are no buttons, selects or drag handles (0 draggable, 0 selects, no card actions; checked twice). "Hired" and "Archived" are unreachable in the UI. The only line is "Contact shared via the outbox." The candidate side Tracker, by contrast, has a status select.
- Fix: add a stage select or buttons per card.

### P17. HURTS: Mobile (390 px) wastes the first screen
- Repro: open any page at 390 px wide.
- Result: the header (logo, nav, user name, Sign out) plus the wrapping 7-tab bar takes about 460 px of an 844 px screen before any content. The landing CTAs are below the fold. On Chat the message box is below the mascot, so the main action needs a long scroll. The employer role title overlaps a striped background and is hard to read. 3 to 17 interactive elements per screen are under 36 px tall or wide. No horizontal overflow, which is good.
- Screenshot: `40-m-home.png`, `42-m-chat.png`, `44-m-role-pane.png`, `47-m-emp-brief.png`
- Fix: collapse nav to a menu button, put the chat input above the mascot, shrink the hero.

### P18. HURTS: The no-model conversation feels scripted and repeats itself
- Repro: after profile hits 100%, send any message.
- Result: replies repeat "That is the full picture. I have started matching you with roles" three times in a row, even for unrelated messages. The question order is fixed, and when I answered out of order it still moved on without noticing. The banner is honest ("No AI model is connected...") but a first-timer who does not run Ollama will judge the product on this. (This is the `HD_LLM=off` setting; with a model it may be better. Not tested.)
- Fix: after completion, answer open questions or hand off to Explore; make the offline brain say "I did not catch that".

### P19. POLISH: Account page is thin; one misleading label
- Repro: Account.
- Result: only name, email "(confirmed)", Download my data, Delete my account. No change password/email/name or notification settings. The email is labelled "confirmed" although no verification email was ever sent or clicked (UNCONFIRMED whether it auto-confirms when SMTP is off). Signing up with an existing email says "that email already has an account" (reveals account existence, while forgot-password is carefully generic). Page took about 2 s to load once (`/account`), others about 1 s.
- Screenshot: `13-account.png`, `55-dup-email.png`
- Fix: add change password, and make the "confirmed" label reflect reality.

### P20. POLISH: Unknown URLs, page titles, headings, one hidden validation
- Repro: open `/nothing-here` while logged in; look at the browser tab; try a 5-character password.
- Result: unknown URLs render the marketing landing page (URL stays `/nothing-here`, with the logged-in nav on top), no 404. Every page has the identical `<title>`. App and signup pages have no `<h1>`; the chat input has only a placeholder, no aria-label. Short password: no visible error text on submit in my capture (the field has a native 8-char minimum, so a browser tooltip probably shows; UNCONFIRMED).
- Screenshot: `38-404.png`
- Fix: add a 404 route, per-page titles and headings.

---

## 4. Real bugs (each reproduced twice)

| # | Bug | Repro (short) | Evidence |
|---|---|---|---|
| B1 | Negation inverted: "I do not want to relocate" stores goal "relocate" and dealbreaker "no want to relocate", summary "wants to relocate" | Chat the sentence, read `/api/humpty/profile` | Marisol and Tobias accounts |
| B2 | Chat corrections ignored | Say "remove relocate from my goals" and "Never relocating"; profile unchanged / adds "no relocating" | Tobias account |
| B3 | Second and later dealbreakers dropped | "No crypto or gambling, no on-call" / "no on-call and I will not work in gambling" store only on-call | two accounts |
| B4 | "Around 75000 pounds" not parsed as salary; Humpty still says "Thanks for that" | Marisol, two separate sends | `salaryMin: null` both times |
| B5 | Synthesised pay max shown as the user's range | say 70k or 75k; profile shows 70-84k / 75-90k | two accounts |
| B6 | Profile reaches 100% complete and "full picture" with no pay (and `opennessKnown:false`) | Marisol after the 6 turns | `completeness:1`, `salaryMin:null` |
| B7 | CV import drops listed skills (Accessibility, Playwright, CSS / Airflow, dbt) | two different CVs | `04-cv-preview.png` |
| B8 | CV import invents skills not in the CV (Product Design, JavaScript, Data Science, Data Engineering) | two different CVs | `04-cv-preview.png` |
| B9 | Chat sends "That is the full picture" repeatedly after completion | send 2+ messages post-100% | both accounts |
| B10 | "Log in" text colour equals the nav background (invisible) | any public page, both themes | `01-home-desktop.png` |
| B11 | "Say what YOU did, not just what the team did" shown on answers full of "I" | three mock answers (46, 99 words, "idk") | `12-mock-feedback.png` |
| B12 | Mock feedback is score by length: "idk" scores 30%; a 99-word, quantified answer scores 72% | mock interview | Q1 and Q2 runs |
| B13 | Multi-city location collapsed to one city ("Leeds or Manchester" to Manchester, "London or Leeds" to London) | two roles | brief panels |
| B14 | Hybrid candidate gets "hybrid ... not your preference" on hybrid roles | Plaster & Co and Thistlefold roles | `09-role-pane.png` |
| B15 | Home and nav show no sign of a pending intro | request intro as employer, view candidate Home | `31-cand-home-with-pending-intro.png` |
| B16 | Employer pipeline has no controls to move a candidate (Hired/Archived unreachable) | pipeline before and after accept | `28`, `34` |
| B17 | Track role button never changes state | click twice on two roles | `50-track-no-feedback.png` |

Not reproduced / ruled out:
- The visa checkbox: it looked broken in one run (Playwright reported "did not change its state"), but on retest the checkbox correctly follows the stored `needsSponsorship` value and survives a reload. The visible state updates after the server round trip. Not a bug. With the filter on, the role count stayed 11, so I could not see it hide anything on this seed data (UNCONFIRMED effect).
- Role count dropping by 2 after one Pass (13 to 11): UNCONFIRMED, could be "seen" counting.
- Does an employer get any email/notification when a candidate uses "Apply with Humpty"? The employer Outbox showed none (UNCONFIRMED whether it appears elsewhere, e.g. in pipeline/home; the candidate was already in the pipeline so dedupe may apply).
- The console was clean except expected 401 (wrong password), 409 (duplicate email) and 403 (candidate opening an employer URL, redirected to /humpty). No JS errors anywhere.

---

## 5. What would make me trust it with my career

1. Show me the profile as a form I can edit, and show me what changed every time Humpty "hears" something ("I understood: wants remote, hybrid OK. Wrong? Edit").
2. A CV import that is conservative: lists exactly what it found, never adds a skill I did not write, and tells me what it ignored.
3. A ranked, explained job list where seniority mismatches are filtered out, plus search and filters I control.
4. A consent card that shows pay, location, work mode, fit reasons and a preview of exactly what is shared, plus a revoke or "withdraw my details" option after yes.
5. Notifications I actually get (email or push) and an unread badge on Intros and Home; a clear statement on the forgot-password page if the server cannot send mail.
6. Real jobs and real companies, with demo content clearly tagged and removable; no "Source: seed" and no fictional footer in a live instance.
7. Employer-side discipline I can verify: blind mode on by default until consent, and a plain statement of what an employer sees before I say yes.
8. Honest fit scores that are stable and explained, with the same pair showing consistent reasoning on both sides.
9. Proof the match is not random: a visible "why not" for jobs that were hidden (visa, dealbreakers) and a count of hidden roles.
10. A real privacy and terms page, a data-retention statement next to the CV box (the claim "text is never stored" is good, put it in plain words), and account controls: change password, change email, export, delete (export and delete exist already, which is a real strength).
11. Mock interview feedback that reads the content (even a model call would do) or is clearly labelled as a length-and-keyword check.

## 6. Things that already work well (so nobody breaks them)

- Landing page tells the story and the example card is clearly labelled as fictional.
- CV flow is short and the preview-before-apply design is right.
- Pay is shown "as stated" or "labelled estimate"; the salary check says "directional, not a market survey".
- The consent loop works end to end: employer request, candidate Yes, employer receives contact in under 2 s.
- Fairness check, Download my data and Delete my account exist and are honest.
- Fast: API 3 to 16 ms, no console errors, no horizontal overflow at 390 px.
- Apply with Humpty (employer-listed roles) explains what will be shared before the click.
