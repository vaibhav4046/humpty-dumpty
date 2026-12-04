# Profile editing, "heard" changes, CV preview and mock feedback: JSON shapes

All endpoints need a signed-in candidate cookie. Errors are `{ "error": "message" }` with 400 (bad input) or 401.

## PATCH /api/humpty/profile

Set or clear any field in one call. Send only what changes. `null` clears a scalar. Nothing is invented: setting
`salaryMin` never sets a `salaryMax`.

Request body (every key optional):

```jsonc
{
  "headline": "string <=160 | null",
  "currentTitle": "string <=100 | null",        // seniority is re-inferred unless "seniority" is sent
  "currentCompany": "string <=100 | null",
  "yearsExperience": "number 0..50 | null",     // null = 0 = unknown
  "seniority": "junior | mid | senior | staff | lead",
  "location": "string <=80 | null",
  "remotePref": "remote | hybrid | onsite | any",
  "remoteModes": ["remote", "hybrid", "onsite"],  // or null. 2+ modes => remotePref "any" and remoteModes kept; 1 mode => remotePref = that mode
  "salaryMin": "number >=0 | null",
  "salaryMax": "number >=0 | null",             // 400 if max < min after the edit
  "currency": "3-letter code",
  "salaryDeclined": true,                        // "prefer not to say": counts as pay answered
  "needsSponsorship": "boolean | null",          // null removes the answer
  "openness": "active | passive | not_looking | null",   // null = not stated yet
  "skills":       { "add": ["react"], "remove": ["css"], "set": ["..."] },
  "goals":        { "add": ["..."],   "remove": ["relocate"], "set": ["..."] },
  "dealbreakers": { "add": ["no on-call"], "remove": ["..."], "set": ["..."] }
}
```

List ops run in this order: `set` (replace), then `remove`, then `add`. Each op is an array of strings (max 20).
Skills are normalised to their canonical name (`react` becomes `React`). Goals and dealbreakers match on exact text or the
same topic (`relocate` removes `no relocation` and `relocation`). Adding a dealbreaker also drops a goal on the same topic.
Limits: 40 skills, 6 goals, 12 dealbreakers.

Response 200:

```jsonc
{
  "profile": { /* full CandidateProfile, see shared/types.ts */ },
  "completeness": 0.75,                // 0..1
  "missing": ["goals", "dealbreakers"], // Humpty questions still open: role years skills goals where salary dealbreakers openness
  "changes": [ /* HeardChange[], same shape as below */ ]
}
```

A field that was earlier skipped in chat is asked again once you clear it through this endpoint.
Pay and openness are never auto-skipped: pay needs a number, or `salaryDeclined: true`; openness needs a stated value.

## "Heard" changes (chat and PATCH)

Every Humpty chat turn streams a `heard` event just before `done`, and mirrors it on `done.heard`:

```
data: {"type":"heard","changes":[ HeardChange, ... ]}
data: {"type":"done","message":{...},"heard":[ HeardChange, ... ]}
```

```jsonc
{
  "field": "dealbreakers",   // currentTitle currentCompany yearsExperience skills goals dealbreakers location
                             // remotePref remoteModes salary openness needsSponsorship leadership
  "label": "Dealbreakers",   // for display
  "before": ["no on-call"],  // string | number | boolean | string[] | null   (null = was not set)
  "after":  ["no on-call", "no relocation"],
  "text": "Added 'no relocation' to your dealbreakers."   // exactly what changed, ready to show
}
```

`salary` is a single change with display strings, for example `"GBP 75,000+"` (minimum only, no invented maximum),
`"GBP 70,000 to 85,000"` or `"prefer not to say"`. Corrections in chat ("remove relocate from my goals", "forget on-call",
"actually I am looking for a staff role instead", "that is wrong, I do not want to relocate") change the profile and the reply
states the change, for example `Removed 'relocate' from your goals.`. When nothing matched, the reply says nothing changed.

## POST /api/humpty/cv

Body `{ "text": "<CV text, 80..30000 chars>", "apply": false }`. The text is parsed and dropped, it is never stored.

```jsonc
{
  "applied": false,
  "found":   [ { "field": "Roles", "value": "Senior Frontend Engineer at Plaster & Co (Mar 2020 - Present); ..." },
               { "field": "Education", "value": "BSc Computer Science, University of Leeds (2012 - 2015)" },
               { "field": "Leadership", "value": "led a team of 4, mentored 3 people" },
               { "field": "Skills", "value": "TypeScript, React, ..." } ],
  "ignored": [ "Contact details (email, phone, links): removed before reading and never kept.",
               "Study dates (2012 - 2015): not counted as work experience.",
               "Pay, goals, dealbreakers and openness: never read from a CV. Humpty asks you instead.",
               "The pasted text itself: not stored, only the facts above." ]
}
```

With `"apply": true` the response also has `"profile"`. New optional profile fields filled from a CV:
`experience: {title, company, period}[]`, `education: string[]`, `leadsPeople`, `mentorsPeople`, `leadershipEvidence: string[]`
(the literal phrases, for example "Led a team of four"). A skill is only returned if it is literally in the text, or is a listed
alias of one; `Leadership` and `Mentoring` are added only when the text says so. The preview and the stored profile use the
same name for each skill: a skill's own name wins over a broader one (`Playwright` stays `Playwright`, it is not stored as
`Testing`), and a tool that only hints at a discipline (`Salesforce`) is kept as written.

## POST /api/humpty/mock/feedback

Body `{ "question": "...", "answer": "..." }`.

```jsonc
{
  "score": 95,                       // 0..100
  "strengths": ["..."], "improvements": ["..."], "tip": "one sentence",
  "engine": "heuristic",             // "llm" when a model scored it
  "label": "Rule-based check (no AI model connected): ...",   // always say how the score was produced
  "signals": [                        // rule-based; for engine "heuristic" the points add up to score
    { "key": "specifics", "label": "Specifics", "points": 20, "max": 20, "note": "Named 3 tools and 8 concrete actions" },
    // numbers 15, ownership 15, structure 15, relevance 15, reasoning 10, reflection 10
  ]
}
```

Answers under 5 words, a repeated-words answer, or "idk" score 0 with the reason in `improvements[0]`. The hint
"Say what YOU did" appears only when no first-person "I did" statement is found.

## Dumpty brief (hiring side)

`HiringBrief.locations?: string[]` keeps every city the manager named ("Leeds or Manchester"); `location` is the joined text.
A title that already says Senior, Staff, Principal, Junior, Lead or Head of counts as the level, so level is not asked again.
Criteria are atomic and flagged `must` (weight 5), nice-to-have (weight 2) or neutral bullet (weight 3).

After a side form (not the chat) changes the brief, call `acknowledgeBriefChange(db, user, roleId)` from
`server/src/brain/agents.ts`. It returns the new assistant message (for example "Thanks, I have saved that. The brief is 86%
complete.") or `null` when nothing changed. `GET` of the Dumpty history already catches up the same way.
