# Contributing to Humpty & Dumpty

Thanks for looking. This is a small project run by one maintainer, so replies are best effort. Small, tested, honest changes get merged fastest.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). To report a security problem, do **not** open a public issue: use [private reporting](https://github.com/vaibhav4046/humpty-dumpty/security/advisories/new) and read [SECURITY.md](SECURITY.md).

## Set up in 5 commands

Needs Node 24 or newer (the server uses `node:sqlite` and native TypeScript stripping, so there is no build step for it).

```bash
git clone https://github.com/vaibhav4046/humpty-dumpty
cd humpty-dumpty
npm ci
npm test
npm run dev
```

`npm run dev` starts the API on :8787 (with `--watch`) and the Vite dev server on :5173. On a fresh local data directory, fictional demo jobs and candidates fill the screens (`HD_DEMO_DATA=auto`), and the app needs no model: without Ollama or a key it uses the built-in rules brain.

If `npm ci` fails while downloading CUDA binaries for `onnxruntime-node` (a dependency of `kokoro-js`), set `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` first. CI does the same.

To run the built app the way a user would: `npm start` (the launcher, `scripts/humpty.mjs`).

## Run the tests

| Command | What it runs |
|---|---|
| `npm test` | server tests (`node:test`) and web tests (`vitest`) |
| `npm run typecheck` | `tsc --noEmit` for server and web |
| `cd server && node --experimental-sqlite --test src/ingest.test.ts` | one server test file |
| `cd web && npx vitest run src/voice` | one web folder |
| `npm run eval -w server` | ranking check on the golden set (compares runs, does not measure real quality) |

CI (`.github/workflows/ci.yml`) runs `npm ci`, typecheck, tests and the web build on every pull request. A separate workflow runs `npm audit` and gitleaks. Please make sure typecheck and tests pass locally before you open a pull request.

Tests never use the network, a real model, real mail or the microphone. Keep it that way: inject a fake (`ingest-testkit.ts` has a fake network for job readers; LLM and mail tests use local fake servers).

## Code style

There is no formatter or linter configured, so match the file you are editing. In short:

- TypeScript, strict. ES modules. Import local files with the `.ts` extension. `erasableSyntaxOnly` is on, so no `enum`, `namespace` or constructor parameter properties.
- Shared types live in `shared/types.ts` and are used by both server and web.
- Validate at boundaries (request bodies, model output, feed data) with `zod`. Never trust external data.
- Prefer new objects over mutating old ones. Prefer early returns over deep nesting. Keep functions and files small.
- Handle errors explicitly. A refusal that a person should read should say what to do next.
- No `console.log` left behind, no secrets in code, no new runtime dependency for something a few lines can do.
- Tests sit next to the code as `*.test.ts` (server: `node:test` and `node:assert/strict`; web: `vitest`). A bug fix comes with a test that fails without the fix.
- Commit messages: `type: description`, where type is one of `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`.

## The rules that make this project what it is

A change that breaks one of these will be sent back, however good the code is.

1. **Consent first.** Nothing is sent to a candidate or an employer on someone's behalf. A candidate's contact details move only after the candidate says yes. No tool, route or job contacts a person on its own.
2. **No auto-apply, no mass outreach.**
3. **No phone-home.** No telemetry. The only outbound requests are ones the operator turned on.
4. **No invented facts.** Pay, skills, employers and numbers that a person did not state are never made up. Estimates are labelled and need enough data.
5. **Names never reach a score.** Matching must not read a name, age or gender.
6. **Say what was and was not tested.** Docs and README claims must be backed by a test, a doc or a run you can point to. Prefer "not tested" to a guess.

## How to add things

### A skill the matcher should recognise

Skills come from a small hand-curated taxonomy in `server/src/skills.ts`: canonical name to lowercase aliases.

1. Add or extend an entry in `TAXONOMY`, for example `Terraform: ['terraform', 'tf', 'opentofu']`.
2. Add a case to the skill tests (`server/src/matching.test.ts` and `server/src/cv.evidence.test.ts` use `extractSkills`/`canonicalSkill`): text that should produce the skill, and a near miss that should not (a short alias like `go` or `ts` is easy to over-match).
3. `cd server && node --experimental-sqlite --test src/matching.test.ts`.

### A job source (an aggregator feed)

Aggregators are public JSON feeds. Check the provider's terms first: they must allow this use, and you must respect their rate limits.

1. Add a pure mapper `fromX(body: unknown): Job[]` to `server/src/ingest/aggregators.ts` (use `toJob` from `ingest/common.ts`; it normalises pay, remote and level).
2. Add an entry to `FEEDS` with `name`, `url`, `map`, `minIntervalMs` (the provider's advised gap) and `closeAfter` (scans that must miss a posting before it is closed).
3. Add the name to `AGGREGATOR_LABEL` in `server/src/ingest/sources.ts`. Aggregator rows never appear on the public, signed-out job list; only employer-sourced rows do.
4. The scanner and the operator settings pick feeds up from `FEEDS` automatically (`KNOWN_SOURCES` in `server/src/settings.ts`).
5. Save a small real response as `server/src/fixtures/x.json` and test the mapper in `server/src/ingest.test.ts` (see the `jobicy` test). Never call the network in a test.

### An ATS provider (a company's public job board)

Each provider has one pure mapper in `server/src/ingest/ats.ts`.

1. Write `fromX(body, token): Job[]` next to the others.
2. Add a `case` to `boardSource(spec)` with the board URL, `accept` header, `parse` (`json` or `text`) and `map`, plus `next` if the board is paged. Add the id to `SUPPORTED_PROVIDERS`.
3. Make `detectAts` recognise the careers-page URL shapes (`found(provider, token)`), and add the label to `ATS_LABEL` in `ingest/sources.ts` if it is missing.
4. Add a fixture in `server/src/fixtures/` and tests in `server/src/ingest.test.ts` (mapper, `boardSource` URL, and that odd tokens are refused) and `server/src/ingest-detect.test.ts` (URL detection).
5. Read the provider's public API terms. Fetching goes through the polite, guarded client (one request at a time per host, gaps, back-off); do not bypass it.

### An MCP tool

Tools live in `server/src/mcp/tools.ts`. Each is a thin wrapper over one of the app's own `/api/humpty/*` or `/api/dumpty/*` routes, so a tool can never do more than the web app lets that user do. Read [docs/MCP.md](docs/MCP.md) first.

1. If the capability does not exist as a route, add the route first (with its own tests and role check). Do not put business logic in the tool.
2. Add a `tool({...})` with `name` (snake_case), `title`, `role` (`'candidate'` or `'company'`), a `zod` input shape, annotations (`READ` for read-only, `WRITE` for your own data) and a `run` that calls `api(call, ...)`. A tool that affects another person needs `destructiveHint`/`openWorldHint` as appropriate and a `userHasConfirmed` guard like `answer_intro` and `request_intro`.
3. Add it to the `TOOLS` array. It is only listed for the role it names.
4. No tool may take free text addressed to a person or send anything to anyone.
5. Test it in `server/src/mcp/mcp.test.ts` with the SDK client, including the refusal path.
6. Add a row to the tool table in [docs/MCP.md](docs/MCP.md).

### A voice or web change

Voice code is in `web/src/voice`; read [docs/VOICE.md](docs/VOICE.md) for what is and is not verified before you change it. UI in `web/src/pages` and the pixel kit in `web/src/pixel`. Keep keyboard use, labels and `prefers-reduced-motion` working.

## Pull request checklist

The template asks for the same things:

- [ ] One change, explained: what and why, in plain words.
- [ ] `npm run typecheck` and `npm test` pass locally.
- [ ] New behaviour has a test; a bug fix has a test that failed before.
- [ ] No secrets, tokens, personal data or real people in code, fixtures or screenshots.
- [ ] None of the six project rules above are weakened.
- [ ] Docs updated if behaviour, env vars, routes or MCP tools changed ([docs/API.md](docs/API.md), [docs/MCP.md](docs/MCP.md), README env table).
- [ ] Claims in docs say what was tested and what was not. Numbers come from a run you can reproduce.
- [ ] Security-relevant change (auth, access control, fetching URLs, consent): say so, and add a test for the abuse case.

Do not edit `package.json` or the lockfile unless the change needs a dependency; say why in the pull request. Do not commit generated files, `data/`, or `.env`.

## Issues

Use the templates. A good bug report has the commit or version, the Node version, what you did, what you expected and what happened (the real error text). Questions about how to use it are welcome as issues too. For anything about a vulnerability, use private reporting, not an issue.

Issues labelled `good first issue` are small and have an acceptance test written down.

## Governance (lite)

- One maintainer, [@vaibhav4046](https://github.com/vaibhav4046), decides what merges and what the project will not do (see the six rules and [docs/ROADMAP.md](docs/ROADMAP.md), section "What we will not add").
- Anyone may propose a change in an issue or pull request. Discussion happens in the open, on the issue or pull request.
- Larger changes (a new dependency, a schema change, a new outward-facing action, anything touching consent or auth) should be opened as an issue first so you do not build something that cannot be merged.
- A contributor who has had several good changes merged can be invited to review or to have merge rights. There is no formal process or timeline yet.
- Releases: there are none yet. Only the latest commit on `main` is supported ([SECURITY.md](SECURITY.md)).
- Licence: contributions are accepted under the project's [MIT licence](LICENSE). There is no CLA.
- The project is independent and is not affiliated with Jack & Jill or any other company.
