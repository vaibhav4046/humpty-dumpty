# Awesome-list pull request text (drafts)

**Drafts for the owner. Nothing has been submitted.** Read [README.md](README.md) in this folder first.

Before any pull request: open the target list, read its contribution guide and recent merged pull requests, and match the entry format, ordering (often alphabetical), description length, and any requirements on project age, stars, licence, releases or documentation exactly. I did not check any list's current rules. **Some lists have minimum-age or release requirements that this project may not meet yet; if it does not, do not submit, and do not argue with the maintainers.** One list at a time. Disclose that you are the author of the project in the PR body (done below). Never ask anyone to react to or upvote the PR.

Candidates (check each is still active and accepts this kind of project): a list of MCP servers (category: recruiting, jobs or productivity), a list of self-hosted software (category: human resources or similar), a list of open-source tools for hiring or HR, a list of local-LLM applications. Pick only lists where the project clearly fits the list's own definition.

## Entry text

One line, neutral, no superlatives. Adapt the format to each list.

Short form:

```
- [Humpty & Dumpty](https://github.com/vaibhav4046/humpty-dumpty) - Self-hosted hiring app with an AI agent for candidates and one for employers; introductions only after the candidate agrees. MIT. TypeScript, SQLite.
```

MCP-server list form (add the list's usual emoji or tags only if it uses them for every entry):

```
- [vaibhav4046/humpty-dumpty](https://github.com/vaibhav4046/humpty-dumpty) - Self-hosted MCP server for a consent-first hiring app: candidates search, match and track jobs; employers write briefs, see blind shortlists and request intros that the candidate must accept. TypeScript, Streamable HTTP and stdio relay, MIT.
```

Self-hosted list form (these lists often require licence and language tags and a link to docs, and may ask for a demo):

```
- [Humpty & Dumpty](https://github.com/vaibhav4046/humpty-dumpty) - Hiring app with an AI agent for candidates and one for employers, consent-first, one process and SQLite. ([Demo](https://github.com/vaibhav4046/humpty-dumpty#quick-start), [Source Code](https://github.com/vaibhav4046/humpty-dumpty)) `MIT` `Nodejs`
```

(There is no hosted demo; the link above points at the quick start. If a list requires a live demo, this project does not meet it.)

## PR title

```
Add Humpty & Dumpty
```

## PR body

```
I'm the author of this project, adding it per the contribution guide.

Humpty & Dumpty is an open-source (MIT) hiring app with an AI agent on each side: a candidate's agent that interviews them and builds an editable profile, and an employer's agent that writes a role brief and ranks candidates blind by default. An introduction is sent only after the candidate accepts. It is self-hosted: one Node 24 process and one SQLite file, no external service required. It also exposes an MCP server (28 tools and 2 workflow prompts; tested with the official SDK client, not with Claude Code, Claude Desktop or Cursor).

Checklist from your guide:
- [ ] Entry is in the right category and in alphabetical order
- [ ] Description is one line, no marketing language
- [ ] Project has a licence (MIT), a README with install steps, and documentation
- [ ] I read the contribution guide and the age / stars / release requirements, and the project meets them (state which here; leave this PR unsent if it does not)

Status, stated plainly: early; no real users yet; measurements are small and listed in docs/EVAL.md; MCP clients other than the SDK client were not driven (docs/MCP.md). Happy to adjust the wording or withdraw if it does not fit the list.
```

## Claims check

| Claim | Evidence |
|---|---|
| Self-hosted; one Node 24 process and one SQLite file; TypeScript | `docs/ARCHITECTURE.md` (stack); `package.json` (`engines.node >=24`); `server/tsconfig.json` |
| MIT | `LICENSE` |
| Agent for candidates and agent for employers; editable profile; role brief; blind by default | `README.md` "In 30 seconds"; `docs/ARCHITECTURE.md` flows 1, 5, 6 |
| Introductions only after the candidate accepts | `docs/ARCHITECTURE.md` flow 6; `server/src/mcp/mcp.test.ts` |
| MCP server, 28 tools, Streamable HTTP and stdio relay | `docs/MCP.md`; `server/src/mcp/tools.ts`; `server/src/mcp-stdio.ts` |
| No hosted demo | `README.md` Status table (no hosted instance), Quick start |
| Early; no real users; small measurements; other MCP clients not driven | `README.md` Status table; `docs/EVAL.md`; `docs/MCP.md` last section |
