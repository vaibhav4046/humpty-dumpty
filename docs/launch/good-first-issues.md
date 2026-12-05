# Good first issues (draft list, not yet created on GitHub)

Draft for the owner. Nothing here has been filed. Each item is small, drawn from a real gap, and has an acceptance test written down. File paths were checked against the repository on 2026-12-04; line numbers drift, so search for the names.

How to use: copy an item into a GitHub issue, add the labels `good first issue` and the area label, and link [CONTRIBUTING.md](../../CONTRIBUTING.md). Sizes: S is under about two hours for someone who has read CONTRIBUTING, M is a half day.

Where the gaps came from: [SECURITY-FINDINGS.md](../SECURITY-FINDINGS.md) open items (section 2; O-05, O-06, O-07 and O-08 are fixed and not listed here), [ROADMAP.md](../ROADMAP.md), [EVAL.md](../EVAL.md), [VOICE.md](../VOICE.md) "NOT verified", [COMPLIANCE.md](../COMPLIANCE.md) known gaps, [DEPLOY.md](../DEPLOY.md) section 11 "Not verified", and the README.

---

## 1. Add a Workable job-board reader (M)

**Why.** `detectAts` already recognises `apply.workable.com/<company>` links and `ATS_LABEL` has a Workable entry, but `SUPPORTED_PROVIDERS` does not list it, so the README has to say "Workable links are recognised but cannot be read yet". An employer who pastes a Workable careers URL gets nothing.

**Files.** `server/src/ingest/ats.ts` (new `fromWorkable`, a `case 'workable'` in `boardSource`, add to `SUPPORTED_PROVIDERS`), `server/src/ingest/sources.ts` (label exists), `server/src/fixtures/workable.json` (new), `server/src/ingest.test.ts`, `server/src/ingest-detect.test.ts`, README "Where jobs come from" (move Workable from "recognised" to "readers"). While in `sources.ts`: `AGGREGATOR_LABEL` lists `himalayas` but `FEEDS` has no Himalayas feed; remove the label or say why it is kept.

**Notes.** Read Workable's own public API documentation and terms first, and use only the public, unauthenticated board data. Do not guess the response shape.

**Acceptance.**
- `boardSource('workable:acme')` returns a source with an https URL, and `boardSource('workable:../x')` returns `null`.
- A test maps a saved real (company-public) response fixture and checks title, company, location, remote flag, URL and posted date.
- `detectAts('https://apply.workable.com/acme/')` returns `supported: true`.
- `npm test` and `npm run typecheck` pass.

---

## 2. Replace hand-written feed samples with real captured ones for four readers (S)

**Why.** DEPLOY.md section 11 says the live readers for SmartRecruiters, Recruitee, Teamtailor and Personio were never checked against a real board (only Greenhouse, Lever, Ashby and Jobicy were, on 2026-12-04). Their tests use hand-written samples.

**Files.** `server/src/fixtures/{smartrecruiters,recruitee}.json`, `server/src/fixtures/{teamtailor,personio}.xml`, `server/src/ingest.test.ts`, `server/src/ingest/ats.ts`, `docs/DEPLOY.md` (the verified list).

**Acceptance.**
- For each provider, one polite request (a single GET, with the project's `User-Agent`) to a real public board (SmartRecruiters and Recruitee have boards in `server/seed/boards.seed.json`; the seed has no Teamtailor or Personio board, so pick any company that publishes one openly); the response is saved trimmed to 3 postings, with a comment giving the date captured.
- Mapper tests run against the real fixture. Any mapper bug found is fixed in the same pull request with a test.
- `docs/DEPLOY.md` section 11 moves each confirmed provider from "Not verified" to "Verified", with the date.

---

## 3. A read-only script that checks which seed boards still answer (S)

**Why.** DEPLOY.md says it is not known whether all 173 seed boards still answer. A board that returns 404 three times is marked dead at run time, but nobody has a list.

**Files.** `scripts/check-boards.mjs` (new; model it on `scripts/discover-boards.mjs`, which already writes a review file and never edits the seed), uses `boardSource` from `server/src/ingest/ats.ts`.

**Acceptance.**
- `node scripts/check-boards.mjs` reads `server/seed/boards.seed.json`, asks each board once, one request at a time with a gap of at least one second, and writes `data/board-check.json` (status per board). It never edits the seed file.
- `--limit N` checks only the first N boards, and a dry run (`--dry`) prints the URLs without requesting.
- A test (or a documented `--dry` run in the pull request) shows the URLs match what `boardSource` builds.
- A line about the script is added to the README developer commands table.

---

## 4. Show the `domainMatch` flag in the employer web UI (SECURITY-FINDINGS O-03) (S)

**Why.** A claim proves control of a domain, not that the company is the real one. The candidate's intro card already shows "domain verified: <domain>" (`web/src/pages/humpty/Intros.tsx`); the employer side still shows a bare "Claimed" tag.

**Files.** `web/src/pages/dumpty/ClaimPanel.tsx`, `web/src/pages/dumpty/BringRoles.tsx`, plus a component test next to the existing ones.

**Acceptance.**
- Where a role or company shows "Claimed", the verified domain and the `domainMatch` flag are shown too (a warning when `domainMatch` is false).
- A test renders the component with a fixture and asserts the domain text appears.
- The domain is rendered as text (no `dangerouslySetInnerHTML`).

---

## 5. Put the missing data in `GET /api/me/export` (COMPLIANCE.md known gaps) (S)

**Why.** COMPLIANCE.md says the export does not include `federation_share`, federated intros (`fed_intros`) or audit rows, so a person's "download everything" is incomplete.

**Files.** `server/src/routes/account.ts` (`exportUser`), `server/src/account.test.ts`, `docs/COMPLIANCE.md` (the "Known gaps" paragraph and the table).

**Acceptance.**
- A test creates a candidate with `federation_share` on and one federated intro row, calls the export and asserts both appear under named keys.
- Audit rows about the person are included with the same fields as `GET /api/me/decisions/export`, and contain no other person's data.
- The COMPLIANCE.md table says "yes" in the export column for those three items.

---

## 6. Make the "read a profile from one chat message" check reproducible (EVAL.md section 2) (M)

**Why.** `docs/EVAL.md` reports 41 of 45 fields for the rules brain and 44 of 45 for a local model on five messages, but there is no script in the repository that produces those numbers, and the table was not re-run after the rules brain was changed. A number nobody can re-run is weak evidence.

**Files.** `server/src/eval/extract.ts` (new, in the style of `server/src/eval/agree.ts` and `bias.ts`), `server/src/eval/extract.messages.json` (the five messages and the expected fields), `server/src/eval/run.ts` for conventions, `docs/EVAL.md`.

**Acceptance.**
- `cd server && HD_LLM=off node --experimental-sqlite src/eval/extract.ts` prints a table of fields right out of 45 and the time per message, using the offline rules brain.
- The expected values are in the JSON file, written by a person, with the five messages from EVAL.md (made-up candidates only).
- The new numbers are pasted into `docs/EVAL.md` with the date and the commit; the old "table not re-run" caveat is updated to say what was re-run.
- No network and no model are needed to run it.

---

## 7. Format dates and money in the user's locale, in one place (i18n groundwork) (M)

**Why.** There is no localisation. Dates and money are formatted with hard-coded locales (`'en-GB'`, `'en'`) in several places, so a user in another country sees UK dates and unlocalised currency. Translating the text is a larger job; this is the small first step.

**Files.** `web/src/pages/humpty/exploreFilters.ts`, `web/src/pages/humpty/Home.tsx`, `web/src/pages/humpty/profileLogic.ts`, `web/src/pages/public/PublicPages.tsx`; new `web/src/format.ts` and `web/src/format.test.ts`.

**Acceptance.**
- `web/src/format.ts` exports `formatMoney(amount, currency)` and `formatDate(iso, options)` built on `Intl`, using the browser's locale by default.
- The four files use it, and `grep -rn "'en-GB'\|toLocaleDateString('en" web/src --include=*.ts --include=*.tsx` finds no non-test hit.
- Tests pass explicit locales (`de-DE`, `en-GB`, `en-US`) and check the output, including a currency with zero decimals.
- Existing tests that asserted `en-GB` output are updated, not deleted.

---

## 8. A real keyboard and screen-reader pass on the voice controls, written down (VOICE.md "NOT verified") (S)

**Why.** VOICE.md lists, as not verified: push-to-talk by hand with a keyboard, and any screen reader. The ARIA roles are in the code and unit tested with jsdom, but nobody has listened to it.

**Files.** `web/src/voice/ui/VoiceControls.tsx`, `web/src/components/AgentChatPanel.tsx`, `docs/VOICE.md` (a new dated subsection under "Accessibility"). Fix anything found in the same pull request with a test.

**Acceptance.**
- Run the built app (`npm start`) and walk the Humpty chat with a keyboard only and with one screen reader (NVDA on Windows, VoiceOver on macOS, or Orca). Do not use the microphone if you do not want to: the controls, notices and chat log can be checked without it.
- VOICE.md gets a table: step, expected, what happened, tool and version. Anything that failed is listed as a new issue.
- Items confirmed are moved out of "NOT verified" with the date and tool. Items not checked stay there.
