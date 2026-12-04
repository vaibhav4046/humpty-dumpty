# EU AI Act groundwork

This is groundwork, not a certification. Nobody has assessed Humpty & Dumpty against the EU AI Act, and nothing here is legal advice. Matching people with jobs is the kind of use the Act lists as high risk (employment and recruitment), so an operator who runs this for real users should get their own legal advice and do their own conformity work. What this repo does is put the pieces that are cheap to build early in place: a record of automated decisions, a way for people to see and export it, a human override on every decision, a bias check and a map of what is stored about a person.

## What makes automated decisions here

All of these are deterministic code, not a language model: no `HD_LLM` setting changes them.

| Decision | Where | What it does |
|---|---|---|
| Match scored | `matching.ts` `matchJobs` | ranks jobs for a candidate (skills, level, place, pay, remote, goals; TF-IDF, optionally embeddings) |
| Shortlist produced | `matching.ts` `matchCandidates` | ranks people for an employer's role against the brief's criteria, blind to names by default |
| Federated shortlist | `federation.ts` | the same against anonymised cards from other servers |
| Intro requested / answered | `services.ts`, `consent.ts`, `federation.intro.ts` | an employer asks; the candidate answers. The candidate's answer is the decision; nothing is released on a no or on silence |

No decision rejects anyone automatically: a ranking orders a list that a person reads, and every action that has an effect on a person (an intro, a contact release) needs a human to ask and the candidate to accept.

## Audit log

Table `audit_log` (`server/src/audit.ts`). One row per automated decision: time, kind, subject (the person it is about, an id), actor (the id of the person who triggered it, if any), a reference (job or role id), whether it was automated, a small `inputs` summary (which basis was used, rank, number of criteria scored, whether names were hidden), the top reasons shown at the time, and the outcome (score, fit label, status). Reasons are capped at 4 items of 160 characters. **No names, emails, CV text or contact details are stored**: ids and numbers only. A test (`audit.test.ts`) checks that none of a test person's name or emails appear in the table.

How rows are written without touching every route: `audit.http.ts` is a middleware that looks at the path of a successful request (matches, shortlist, intro request, intro answer, withdrawal, job vote) and logs from the JSON response. Logging never throws; if it fails, a line goes to the server log and the decision is unaffected. Repeats of an identical decision for the same person and reference are skipped.

Append-only and tamper-evident:

- Database triggers abort `UPDATE` and `DELETE` on `audit_log`, except for the two erasure columns below.
- Every row's `hash` is SHA-256 over the previous row's hash and the row's content, so editing or removing a row breaks the chain. `GET /api/admin/audit/verify` (admin) walks it and says where it broke.
- Limits: someone with write access to the database file can drop the triggers and rebuild the whole chain, so this proves nothing against the operator. It makes accidental or casual edits visible, which is what the groundwork needs. For stronger evidence, copy the latest hash somewhere the operator cannot write to.

What a person can see:

- `GET /api/me/decisions` lists decisions about them (`?as=subject`, default) or that they triggered (`?as=actor`), newest first, with `limit` and `before` paging. Each row carries `howToOverride`.
- `GET /api/me/decisions/export` downloads both lists as JSON.

## A human can override

| Decision | The person's override |
|---|---|
| A job match | vote the role down or hide it (`POST /api/humpty/jobs/:id/vote`); the ranking adjusts. Nothing applies, requests or sends for the candidate |
| Being on a shortlist | switch off discoverable, set "not looking", or switch off "share across instances": you stop appearing at once |
| An intro request | accept, decline or ignore; after a yes, withdraw (`.../revoke`) |
| An employer's shortlist | the employer reads it and chooses; save, pass and "why" feedback shape later ranking |

## Data about a person: export and erasure

`GET /api/me/export` (`routes/account.ts` `exportUser`) returns: account, profile, discoverable flag, tracker, votes, intros, chat messages, emails, roles and pipelines, webhooks, settings and signals. `DELETE /api/me` (`eraseUser`) is a hard delete in one transaction: roles and their pipelines, candidate row, tracker, votes, seen list, messages, outbox, sessions, tokens, signals, settings, webhooks, and any `kv` entry whose key contains the person's id.

Checked against the Phase 5 tables:

| Data | In `/api/me/export`? | Removed by `DELETE /api/me`? |
|---|---|---|
| `federation_share` (second opt-in, a column on `candidates`) | no (it is a column, not in the profile JSON); readable at `GET /api/federation/consent` | yes (the candidate row goes) |
| Federated intros (`fed_intros`) | no; readable at `GET /api/federation/intros` | yes, by `ON DELETE CASCADE` on the user ids (this server's records only; see FEDERATION.md for the other server's copy) |
| Audit rows (`audit_log`) | no; in `GET /api/me/decisions/export` | not deleted: a trigger sets `subject` and `actor` to `erased` and leaves the rest (hash-chained content excludes those two columns, so the chain still verifies) |
| Domain review requests (`domain_reviews`) | no; the person's own at `GET /api/boards/reviews` | yes, by `ON DELETE CASCADE` on `user_id` (a database created before this column constraint existed keeps its rows; no such database has shipped) |

Known gaps in the existing export, which this work did not change because `routes/account.ts` belongs to another change: it does not include `federation_share`, `fed_intros` or the audit rows; use the three endpoints above next to it. The audit rows kept after erasure hold ids that no longer point at anyone, scores and reasons, which is why they are kept.

## Fairness

`server/src/eval/bias.ts` swaps names, gender-coded words and age cues in the golden profiles and measures how much rankings move. Result and its limits are in [EVAL.md](EVAL.md) section 4. In short: names never reach a score; free text in a summary moves rankings a little, but a neutral filler of the same length moved them as much, so the effect is from added words, not from the cues; the sample is 12 synthetic profiles, so this is a smoke check, not a bias audit. Gender and age are not stored, so outcome rates by group cannot be computed on this server.

## What is not here

- A risk management system, data governance for training data (there is no training: no model is fitted on user data), technical documentation to the Act's annex standard, accuracy and robustness testing on real data, post-market monitoring, a conformity assessment, registration, or a named human oversight role.
- Transparency notices in the UI that say, before use, that ranking is automated. The decision endpoints return a note and per-row override text; there is no web screen for the decision log yet.
- Retention limits on `audit_log`. Rows stay until the operator deletes the database.
- Legal basis, DPIA and data processing records under the GDPR. These belong to the operator.
