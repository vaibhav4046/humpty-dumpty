# Hosting Humpty & Dumpty for real people

This is the checklist for running a public instance. What is **verified** and what is **not** is marked at the end.

## 1. Run it

**Docker** (not built by the author's machine, build once and check `/api/health`):

```powershell
docker compose up -d --build
```

**Plain Node 24** (verified):

```powershell
npm ci
npm run build
$env:HD_HOST = "0.0.0.0"; $env:HD_DATA_DIR = "D:\hd-data"; npm start
```

State is one SQLite file (`humpty.db`) in `HD_DATA_DIR`. Back it up (section 6).

## 2. TLS and the reverse proxy

Terminate TLS in front of the app. Caddy does it with two lines:

```
jobs.example.com {
    reverse_proxy localhost:8787
}
```

Then set:

| Variable | Value | Why |
|---|---|---|
| `HD_PUBLIC_URL` | `https://jobs.example.com` | links in reset and verification emails |
| `HD_TRUST_PROXY` | `on` | rate limits use the real client address from `X-Forwarded-For`. **Only** turn on behind your own proxy: otherwise anyone can fake the header |

With `on`, session cookies get `Secure` and the server sends HSTS when the proxy reports HTTPS.

## 3. Real email

Without `HD_SMTP_URL` every email stays in the in-app outbox (fine for trying it out, useless for real users).

```
HD_SMTP_URL=smtps://user:password@smtp.yourprovider.com:465     # implicit TLS
HD_SMTP_URL=smtp://user:password@smtp.yourprovider.com:587      # STARTTLS
HD_MAIL_FROM="Humpty & Dumpty <hello@jobs.example.com>"
```

- Percent-encode special characters in the user and password (`@` becomes `%40`).
- The client refuses to send credentials over a non-TLS connection to anything except localhost.
- Outbox status shows `sent`, `pending` (retrying every 15 s, five tries) or `failed` with the error in the database (`outbox.last_error`).
- Once SMTP is on, new accounts must confirm their email before they can list a role or be introduced to people. Password reset works through the same mail.
- Configure SPF, DKIM and DMARC for the sending domain at your mail provider, or messages land in spam.

## 4. A brain

The built-in rules-based interviewer works without any model. For fluent conversation:

```
# a hosted or self-hosted OpenAI-compatible server
HD_LLM=openai
HD_LLM_URL=https://your-provider.example/v1
HD_LLM_MODEL=the-model-name
HD_LLM_KEY=...

# or a local Ollama
HD_LLM=ollama
HD_LLM_MODEL=qwen3.5:4b
```

Chat text is sent to that server. Say so in your privacy policy if it is not your own machine.

## 5. Real jobs

On start and every `HD_JOBSCAN_HOURS` (24) the server pulls the public Remotive, Arbeitnow and Jobicy feeds. Add company boards that publish their openings through public Greenhouse, Lever or Ashby endpoints:

```
HD_BOARDS=greenhouse:gitlab,lever:spotify,ashby:ramp
```

(the part after the colon is the company's board name in its careers URL). Postings that leave a feed are removed on the next scan unless someone is tracking them. Postings keep their source and a link back to the employer.

Employers who sign up can list their own roles: Dumpty, Settings, "List this role". Candidates see the summary and pitch only; criteria, signals and anti-signals stay private. Applying is the candidate's consent: the employer then receives the profile summary and contact details.

## 6. Backups

```powershell
npm run backup -w server          # writes data/backups/humpty-<time>.db, keeps the newest 7
```

or set `HD_BACKUP_HOURS=24` to do it automatically. Copy the folder off the machine. Restore by stopping the server and replacing `humpty.db` with a backup.

## 7. People's rights

Every account has **Account, Download my data** (JSON) and **Delete my account** (hard delete of profile, tracker, intros, messages, emails, and for employers their roles and listings). If you host this for the public you are the data controller: publish a privacy policy and a contact address.

## 8. What is verified and what is not

Verified by automated tests on the author's machine: SMTP client against a local fake server (auth, UTF-8, header-injection guard, retry/give-up), reset and verification flows, listing and apply flow, export and delete, feed mappers against hand-written samples of each feed shape, pruning, backups, proxy-aware client IP. One live fetch of Remotive and Arbeitnow was done on 2026-12-02 and of Greenhouse, Lever, Ashby and Jobicy on 2026-12-04 to confirm the response shapes.

**Not verified:** delivery through a real SMTP provider (including STARTTLS and implicit TLS); the Dockerfile and compose file (Docker was not available); the GitHub Actions workflow; running behind a real reverse proxy; load (single process, SQLite, not load-tested); voice in production (needs HTTPS for the microphone); a hosted LLM.
