# r/LocalLLaMA draft

**Read the subreddit rules (self-promotion ratio, AI-built project flair, allowed days) before posting; not checked.**

**Draft for the owner. Not posted.** Read [README.md](README.md) in this folder first. Check the subreddit's current rules on self-promotion, flair and project posts before posting (not checked while writing this). This draft is deliberately about what runs locally and what the numbers do and do not show.

## Title

```
Open-source two-sided hiring app that runs on a local 4B model via Ollama (or no model at all) - measured on 5 messages, so take it lightly
```

## Body

I'm the author. This is an open-source (MIT) hiring app with two chat agents: Humpty interviews a candidate and builds an editable profile, Dumpty helps an employer write a role brief and ranks candidates (blind by default). An intro only goes out after the candidate says yes. One Node process and one SQLite file. Independent project inspired by public descriptions of Jack & Jill (closed and hosted), not affiliated.

The local-model angle, with the real numbers and their limits:

- **What the model does.** It does the interviewer's replies and a second JSON call that extracts profile facts from what the person said. The extracted fields are validated with zod and a change is only accepted if it matches the user's own text. The model has no tools.
- **What the model does not do.** Ranking. Matching and shortlist scoring are deterministic code (skills, level, place, pay, goals, TF-IDF or embeddings). Changing `HD_LLM` does not change the ranking numbers.
- **Brains, in the order `HD_LLM=auto` tries them.** Claude if `ANTHROPIC_API_KEY` is set, else local Ollama if it answers and has the model (default `qwen3.5:4b`), else an OpenAI-compatible server if you set `HD_LLM_URL` or a preset, else the built-in rules interviewer. You can pin one with `HD_LLM=ollama|openai|claude|off`.
- **Fallback.** If the model is cold or slow, the reply falls back to the rules brain after 12 seconds.
- **Privacy guard.** Local Ollama gets text unchanged. For any hosted endpoint, emails, links, phone numbers and "my name is ..." are replaced with placeholders first. It is regex-based, so it will miss some things.
- **Embeddings.** `HD_EMBED=auto` tries Ollama (`all-minilm`), then an in-process ONNX MiniLM if the package is installed, else TF-IDF. On the small eval set Ollama embeddings gave the same numbers as TF-IDF.

The measurement (docs/EVAL.md, run on my laptop, 2026-12-04):

| Brain | Profile fields read right (5 first messages, 45 fields) | Time per message |
|---|---|---|
| Offline rules (`HD_LLM=off`) | 41 / 45 | under 0.2 s |
| `qwen3.5:4b` through Ollama, 6 GB laptop GPU | 44 / 45 | about 3.7 s |

Please read this as a smoke check. It is five made-up messages written by me, not a benchmark. I have not measured Claude or any hosted preset, and I have not tested other local models. The 4B model fixed most of what the rules brain missed (a place named in passing, "I lead a data science team in Berlin") and was fluent but sometimes odd in conversation. After that table was made I changed the rules brain, so the rules-brain row is slightly out of date.

Not measured: real postings with real candidates, and whether any of this leads to interviews. The match-quality numbers (mean NDCG@5 0.966 and 0.972 on a 26-job synthetic pool) use labels written by AI models, not people.

Try it (Node 24, Ollama optional):

```
git clone https://github.com/vaibhav4046/humpty-dumpty
cd humpty-dumpty && npm ci
ollama pull qwen3.5:4b      # optional
node scripts/humpty.mjs
```

The app shows which brain it is using. Fictional demo data is on by default locally, so you can try both sides without inviting anyone.

What I would like from this sub: try a different local model through `HD_LLM_URL` and tell me which one extracts fields best, and where the interviewer goes wrong. If you have a better way to evaluate profile extraction than my five messages, I would take it.

Repo: https://github.com/vaibhav4046/humpty-dumpty (`docs/EVAL.md` has the details and the not-measured list.)

## Author notes (not for posting)

- Do not claim a speed or accuracy for any other model. None was measured.
- Do not say it "beats" anything.
- The 6 GB GPU number is one laptop, with the model warm; do not generalise it.

## Claims check

| Claim | Evidence |
|---|---|
| Humpty / Dumpty roles, editable profile, brief, blind ranking, intro after yes | `README.md`; `docs/ARCHITECTURE.md` flows 1, 5, 6 |
| One Node process, one SQLite file; MIT; independent, not affiliated | `docs/ARCHITECTURE.md`; `LICENSE`; `README.md` footer |
| Interviewer replies plus a second JSON extraction call, validated with zod, merged | `README.md` "How it works" (Brain); `server/src/brain/` |
| A profile change is accepted only if it matches the user's own text; the model has no tools | `docs/THREAT-MODEL.md` section 3, boundary 4 |
| Ranking is deterministic and does not call the chat model; changing `HD_LLM` does not change the ranking numbers | `docs/EVAL.md` section 1 ("The ranker does not call the chat model"); `docs/COMPLIANCE.md` ("All of these are deterministic code") |
| `auto` order: Claude key, Ollama, OpenAI-compatible, rules; pinning values | `server/src/llm.ts` `probeLlm` (Claude branch first when a key is set, then local, then hosted); `server/src/config.ts` (`HD_LLM`). Note `docs/DEPLOY.md` section 5 still lists the older order without Claude |
| Default model `qwen3.5:4b` | `server/src/config.ts` (`HD_LLM_MODEL`) |
| Fallback to the rules brain after 12 seconds | `README.md` "The brain"; `docs/DEPLOY.md` section 5 ("The 12 second first-token timeout") |
| Local Ollama text unchanged; hosted text scrubbed by regex, best effort | `server/src/llm.ts` `redactForHosted`; `README.md` "Privacy guard" |
| Embeddings order; Ollama embeddings same numbers as TF-IDF on the eval set | `README.md` "Embeddings"; `docs/EVAL.md` section 1 |
| 41/45 and under 0.2 s; 44/45 and about 3.7 s; 5 messages; 6 GB laptop GPU | `docs/EVAL.md` section 2 |
| The 4B model fixed all but the Manchester miss; rules brain changed after the table | `docs/EVAL.md` section 2 (misses paragraph and "After this table was made") |
| "Fluent but sometimes odd" | `README.md` "How it compares" ("A 4B local model is fluent but sometimes odd") |
| Claude and hosted presets not measured | `docs/EVAL.md` section 3 |
| 0.966 and 0.972 on 26-job synthetic pool, labels by AI models | `docs/EVAL.md` section 1 |
| Demo data on by default locally | `server/src/config.ts` (`HD_DEMO_DATA=auto`); `README.md` Quick start |
| App shows which brain is active | `server/src/app.ts` (`/api/health` `llm`); `web/src/components/BrainNote.tsx` |
