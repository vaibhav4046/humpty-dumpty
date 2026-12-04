# Go live: the steps only the owner can do

The code is ready for these. Each one needs an account or a secret, so a person has to do it. Never paste a key into chat or commit it; put it in the host's environment settings.

## 1. Host it (Render, about 10 minutes)

1. Sign in at render.com with GitHub and allow access to the `humpty-dumpty` repository.
2. New > Blueprint > pick the repository. Render reads `render.yaml`.
3. The blueprint uses the free plan. It has no disk, so the database is wiped on every restart and the site sleeps when idle: fine for a demo. For real users, switch to the paid "starter" plan with a disk (see the comments at the top of `render.yaml`; Render then asks for a card), or set `HD_BACKUP_URL`.
4. Render asks for the values marked `sync: false`. Leave any you do not have blank.
5. On Render the site address is picked up automatically. Set `HD_PUBLIC_URL` only if you add a custom domain.
6. Set `HD_ADMIN_EMAIL` to your own email before anyone signs up. Otherwise the first account created becomes the admin.
7. Set `HD_DEMO_DATA=off` so real visitors never see sample people.

This blueprint and the Dockerfile were deployed once on 2026-12-04 on the free plan and the first build came up healthy. The paid route with a disk has not been run.

## 2. Real email (Resend)

1. Create an account at resend.com and verify a sending domain (they give you DNS records to add).
2. Create an API key.
3. In Render's environment settings set:
   - `HD_MAIL_PROVIDER` = `resend`
   - `HD_MAIL_HTTP_URL` = `https://api.resend.com/emails`
   - `HD_MAIL_HTTP_TOKEN` = the key
   - `HD_MAIL_FROM` = `Humpty & Dumpty <hello@your-verified-domain>`
4. Redeploy. `GET /api/health` should then show `"emailConfigured": true`. Send yourself a password reset to confirm delivery.

Until this is done, intros, digests and reset links stay in the in-app outbox (reset links also go to the server log).

## 3. The model

- **Claude:** set `ANTHROPIC_API_KEY` in the host's environment. With `HD_LLM=auto` (the default) the server then uses Claude. `HD_CLAUDE_MODEL` picks the model (default `claude-opus-5-5`); `HD_CLAUDE_EFFORT` is `low` by default. You pay Anthropic per use. Emails, phone numbers and links are removed from chat text before it is sent.
- **Local model:** on a machine with Ollama, run `ollama pull qwen3.5:4b` and leave `HD_LLM=auto`. A small cloud instance cannot run this; it is for a home server or a GPU box.
- **Neither:** the offline rules brain runs. See `docs/EVAL.md` for how they compare on the checks that were run.

## 4. Real employers and candidates

Code cannot supply these. What the app does to help:

- Public roles from the seed boards are read automatically when `HD_LIVE_JOBS` is on, so candidates see real openings from day one.
- An employer can claim their own roles by proving they control the company domain (a DNS TXT record or a file on their site).
- Nothing emails an employer on its own. Any outreach is yours to write and send.
