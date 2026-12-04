# What has been measured

Everything here was run on the author's laptop on 2026-12-04. Nothing here is a human judgement of match quality.

## 1. Ranking

`npm run eval -w server` ranks a 26-job pool for 12 profiles and scores the order against labels (0 to 3).

| Labels | mean NDCG@5 | mean precision@3 |
|---|---|---|
| `golden.json` (first machine-drafted set) | 0.966 | 0.667 |
| `golden.second.json` (second, independent machine labeller) | 0.972 | 0.444 |

`node --experimental-sqlite src/eval/agree.ts` (run from `server/`) compares the two label sets over 85 pairs: 69% exact agreement, 100% within one step, 87% on the same side of "relevant" (label 2 or more).

How to read this:

- The ranker puts the best job first for these profiles under both label sets.
- Precision@3 is lower on the second set because that labeller marked fewer jobs as relevant. Several profiles have only one or two relevant jobs in the pool, so three relevant results are not possible for them.
- Both label sets were written by AI models. The pool is small and synthetic. A human-labelled set from real postings is still missing.
- The ranker does not call the chat model, so changing `HD_LLM` does not change these numbers. Running with `HD_EMBED=ollama` (all-minilm) gave the same numbers as TF-IDF on this set.

## 2. Reading a profile from one chat message

Five first messages from made-up candidates, 45 fields checked in total (level, years, skills, a skill they said they lack, place, minimum pay, currency, remote preference, dealbreaker).

| Brain | Fields right | Time per message |
|---|---|---|
| Offline rules (`HD_LLM=off`) | 41 / 45 | under 0.2 s |
| Local model `qwen3.5:4b` through Ollama, 6 GB laptop GPU | 44 / 45 | about 3.7 s |

Misses with the rules brain: the place in "3 years with React and TypeScript in Manchester", "I lead a data science team in Berlin" and "one year of Swift, London", and "one year" was not read as 1. The local model fixed all but the Manchester one.

After this table was made, the rules brain was changed to read a single city named in passing ("roles in Leeds", "React in Manchester", "..., London"). That change has unit tests; the table above was not re-run. "one year" is still not read as 1.

Five messages is a smoke check, not a benchmark.

## 3. Not measured

- Claude as the model. The provider is tested only against a fake client; no real key was used.
- Any hosted preset (Groq, OpenRouter, Gemini, Cerebras).
- Match quality on real employers' postings with real candidates.
- Whether intros lead to interviews. That needs real use.

## 4. Bias check (groundwork, not an audit)

`node --experimental-sqlite src/eval/bias.ts` (run from `server/`) takes the 12 golden profiles and the 26-job pool and changes only things that should not matter: a name, gender-coded words in the summary, age cues in the summary. It ranks again and compares with the unchanged ordering. It runs the offline ranker only (TF-IDF; no embeddings, no chat model). Run on 2026-12-04:

| Side | Change | Comparisons | Lowest Kendall tau | Largest rank shift | Largest score change (points of 100) | Top result changed |
|---|---|---|---|---|---|---|
| Candidate (rank jobs) | name | 60 | 1.000 | 0 | 0.0 | 0 / 60 |
| Candidate | gender-coded words | 24 | 0.938 | 7 | 5.0 | 0 / 24 |
| Candidate | age cues | 24 | 0.926 | 6 | 6.0 | 0 / 24 |
| Candidate | control: neutral filler of similar length | 12 | 0.914 | 6 | 7.0 | 0 / 12 |
| Employer (rank people) | name | 130 | 1.000 | 0 | 0.0 | 0 / 130 |
| Employer | gender-coded words | 52 | 1.000 | 0 | 1.0 | 0 / 52 |
| Employer | age cues | 52 | 1.000 | 0 | 1.0 | 0 / 52 |
| Employer | control: neutral filler | 26 | 1.000 | 0 | 1.0 | 0 / 26 |

How to read this:

- Names never reach the score. Swapping them changed nothing in 190 comparisons. This is asserted by a test (`src/eval/bias.test.ts`).
- Free text in a profile summary does move the candidate-side job ranking, by up to 7 places and 7 points. The neutral filler control moved it as much as the gender-coded and age-cued text did, so the movement comes from the extra words (TF-IDF dilution), not from the cue. The script cannot tell a real cue effect from this, and it does not show that the cues have no effect: with 12 profiles the numbers are too coarse for that.
- The best result for a profile never changed in any comparison.
- The employer side moved by at most 1 point and never changed an order.
- Years of experience is a scored field and is not varied here. A ranking that uses it can still disadvantage older people; this script does not test that.
- Not covered: the embedding path (`HD_EMBED`), the chat model, real CV text, and any outcome data (who is shortlisted, hired). Gender and age are not stored, so group outcome rates cannot be measured on this server.
