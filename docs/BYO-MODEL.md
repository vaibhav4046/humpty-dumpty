# Bring your own model

Anyone with an account, candidate or employer, can connect their own model on the **Account** page ("Your AI model"). Their agent then
thinks with it: chat replies, fact extraction, mock-interview feedback and CV tailoring drafts.

Order of use for each person: **their own model**, then **the server's model** (the `HD_LLM` settings), then **the offline rules brain**.
If their own model fails on a call, that one call falls back to the rules brain; nothing breaks.

## What you can connect

| Choice | What to enter |
|---|---|
| Claude (Anthropic) | an Anthropic API key and a model: `claude-opus-5-5`, `claude-sonnet-5-5` or `claude-haiku-5-5` |
| OpenAI-compatible | a base URL (the part before `/chat/completions`), a key and a model name |

Presets for the OpenAI-compatible choice (check the vendor's docs if one stops working, these addresses change):

| Service | Base URL |
|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` |
| Together | `https://api.together.xyz/v1` |
| Your own Ollama on a public address | `https://your-host/v1` |

**Test** sends one tiny request ("reply ok") and shows a plain answer: `key rejected`, `model not found`, `could not reach ...`, or a pass.

## Privacy

- The person's messages go to the provider they chose, under that provider's terms. Emails, phone numbers and links are removed first.
- The key is encrypted (AES-256-GCM, bound to the account) before it is stored. It is never sent back to the browser, never written to the
  audit log, and never readable through an API or MCP access token: these routes need the signed-in web session.
- Deleting the account deletes the saved model.

## Operator notes

- The encryption key is `secret.key` in `HD_DATA_DIR` (created on first use, mode 0600). It is **not** in the database, so a database
  backup alone cannot open saved keys. Back the file up separately if you want saved keys to survive a disk loss.
- On hosts with an ephemeral disk (Render free, some containers) set `HD_SECRET_KEY` (`openssl rand -base64 32`). Without it a restart
  makes a new key: saved model keys become unreadable, the person's agent falls back to the server model, and the Account page asks them
  to enter the key again.
- A person's base URL must be a public address. Loopback, private, link-local and similar addresses are refused when saved and again
  at connect time (DNS rebinding included). `HD_ALLOW_PRIVATE_LLM=on` lifts this, for a single-user or LAN install only.
- Limits: 10 saves and 20 tests per person per hour. Each save, test and removal is written to the audit log (provider, model and host; no key).

## API

`GET /api/me/llm`, `PUT /api/me/llm` (`{provider:'claude', model, apiKey?}` or `{provider:'openai', baseUrl, model, apiKey?}`; leave
`apiKey` out to keep the saved key for the same provider and address), `DELETE /api/me/llm`, `POST /api/me/llm/test`. Cookie session
only; any request with an `Authorization` header gets 403.
