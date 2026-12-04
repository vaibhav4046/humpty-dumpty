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
