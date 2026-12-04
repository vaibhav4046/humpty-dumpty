## What and why

<!-- One change, in plain words. Link the issue if there is one. -->

## How it was checked

<!-- Commands you ran and what they printed. Say what you did NOT test. -->

- [ ] `npm run typecheck`
- [ ] `npm test`

## Checklist

- [ ] New behaviour has a test; a bug fix has a test that failed before the fix
- [ ] No secrets, tokens, personal data or real people in code, fixtures, logs or screenshots
- [ ] None of the project rules are weakened: consent first, no auto-apply, no phone-home, no invented facts, names never reach a score
- [ ] Docs updated if behaviour, env vars, routes or MCP tools changed (`docs/API.md`, `docs/MCP.md`, README env table)
- [ ] Claims in docs and comments say what was tested and what was not
- [ ] Touches auth, access control, URL fetching or consent? Say so here and name the abuse case the test covers:
- [ ] `package.json` and the lockfile are unchanged, or the change needs a dependency and I explained why
