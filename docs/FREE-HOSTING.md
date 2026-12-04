# Free hosting that keeps your data

Written 2026-12-04. Vendor facts below were read from the vendors' own docs on that date (links at the end); limits change, so re-read before you rely on them. Where a step has **not** been run against the real service, it says so.

## The problem

Render's free web service has no disk. Its docs say changes to the filesystem, "local SQLite databases, etc.", are lost on every redeploy, restart and spin-down, and that free services spin down after 15 minutes without inbound traffic. This app keeps everything in one SQLite file, so a free Render service forgets every account each time it sleeps.

The server already has the fix built in (`server/src/backup.ts`, wired in `server/src/index.ts`):

- `HD_BACKUP_URL` is one HTTPS URL that accepts `PUT` (upload) and `GET` (download). `HD_BACKUP_TOKEN`, if set, is sent as `Authorization: Bearer <token>`.
- After every scheduled backup (`HD_BACKUP_HOURS`) and once more on SIGTERM or SIGINT (capped at 10 seconds), the SQLite snapshot is uploaded to that URL.
- At boot, **only if `humpty.db` is missing or empty**, the server downloads the object, checks that it starts with the SQLite header and passes `PRAGMA quick_check`, and restores it before opening the database. An existing database is never overwritten. A `404` or `403` from the URL means "no backup yet" and boot continues with a fresh database.
- The URL and token are never written to the log.

What is missing is a free place to put that one object. Presigned S3-style URLs expire, so they are a poor fit for a server that needs the same URL every boot. The target below uses a fixed URL and a bearer token instead.

## Option A: a Cloudflare Worker plus Workers KV (no server to run)

The Worker is in `deploy/cloudflare-backup/` (about 40 lines). It stores the request body of a `PUT` under one KV key and returns it on `GET`. It refuses anything without the bearer token, anything that is not a SQLite file, and anything over 25 MiB.

### What was read

| Fact | Source |
|---|---|
| KV free plan: 100,000 reads a day, 1,000 writes a day (to different keys), 1 GB storage, 25 MiB per value, one write per second to the same key | Cloudflare KV limits page |
| Workers free plan: 100,000 requests a day, 10 ms CPU per request, 100 MB request body (from the domain's plan), 50 subrequests | Cloudflare Workers limits page |
| `env.NAMESPACE.put(key, value)` accepts string, `ReadableStream` or `ArrayBuffer`; `get(key, "arrayBuffer")` resolves to `null` for a missing key | KV API pages |
| Writes "can take up to 60 seconds" to be visible in other parts of the world | KV write page |
| `wrangler.toml` keys `name`, `main`, `compatibility_date`, `[[kv_namespaces]]` with `binding` and `id`; commands `npx wrangler kv namespace create <NAMESPACE>`, `npx wrangler secret put <KEY>`, `npx wrangler deploy` | Wrangler configuration and command pages |

I did not find a statement on any of those pages that a card is required for Workers or KV, and I did not check the account sign-up flow. Whether R2 (object storage) needs a card was not stated on its pricing page, so R2 is not recommended here.

### Steps

Needs Node on your machine and a free Cloudflare account.

1. Create the KV namespace:

   ```sh
   cd deploy/cloudflare-backup
   npx wrangler kv namespace create BACKUP
   ```

   Put the namespace id it reports into `wrangler.toml` in place of `REPLACE_WITH_THE_NAMESPACE_ID`. (Wrangler may offer to update the config itself; its `--update-config` option exists per the command page. I did not run it. You may need `npx wrangler login` first; that page only listed the command by name.)

2. Make a long random token and store it as a Worker secret:

   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   npx wrangler secret put BACKUP_TOKEN      # paste the token when asked
   ```

3. Deploy:

   ```sh
   npx wrangler deploy
   ```

   It prints the Worker URL, `https://humpty-backup.<your-subdomain>.workers.dev`.

4. Check it by hand before trusting it. Make a snapshot first (`npm run backup -w server` writes one to `data/backups/`):

   ```sh
   T=<the token>
   U=https://humpty-backup.<your-subdomain>.workers.dev
   curl -i -X PUT -H "Authorization: Bearer $T" --data-binary @data/backups/<file>.db $U     # expect 200 "stored"
   curl -s -o check.db -w "%{http_code}\n" -H "Authorization: Bearer $T" $U                    # expect 200
   curl -i $U                                                                                  # expect 401
   ```

5. Set `HD_BACKUP_URL=$U` and `HD_BACKUP_TOKEN=$T` on the host.

### Render free

`render.yaml` in this repo is a Blueprint for a free Docker web service (it says it was deployed once on the free plan on 2026-12-04 and the first build came up healthy).

1. In Render: **New > Blueprint**, pick your fork of this repo, accept the `humpty-dumpty` service on the `free` plan.
2. Render prompts for the `sync: false` variables. Fill in:
   - `HD_BACKUP_URL` and `HD_BACKUP_TOKEN` from step 5 above.
   - `HD_ADMIN_EMAIL`: your email. Set it before anyone signs up, otherwise the first account becomes the admin.
   - Email, if you want real confirmation and reset mail: Render's docs say free web services cannot send outbound traffic on ports 25, 465 or 587, so SMTP will not work. Use `HD_MAIL_HTTP_URL` or `HD_MAIL_PROVIDER=resend` with `HD_MAIL_HTTP_TOKEN` (see `docs/DEPLOY.md` section 4). Without any mail, links appear only in the server log and every account starts confirmed.
3. Change `HD_BACKUP_HOURS` from `24` to `1`. At one backup an hour the Worker sees at most 24 writes a day, far under the 1,000 limit. Backups only run while the instance is awake.
4. Open `https://<your-service>.onrender.com/api/health`. In the logs you should see `[hd] backup restore: no remote backup yet (HTTP 404)` on the very first boot and `[hd] backup restore: restored N bytes from remote backup` after a later wake-up.

### What you still lose, honestly

- **Changes since the last backup.** If the instance is killed without a SIGTERM, or the 10-second final upload does not finish, everything since the last hourly backup is gone. Render's deploy docs describe SIGTERM followed by SIGKILL after a default of 30 seconds for the old instance during a deploy. Those docs do not say what a free service gets when it spins down for idleness, so whether the final-backup-on-SIGTERM runs at spin-down is **unverified**.
- **A just-written backup may not be visible yet.** KV says writes can take up to 60 seconds to be visible elsewhere. If the instance wakes within a minute of a backup and lands on a different Cloudflare location, it can restore the previous copy.
- **Size.** KV values max out at 25 MiB. A database with many ingested postings can grow past that (check the size of `humpty.db` with `ls -l`). The Worker answers `413` and the server logs `upload HTTP 413`. At that point you need a different target.
- **One object, no history.** Each upload overwrites the last. A bad upload from a corrupted database would replace a good copy. The Worker only rejects files that do not start with the SQLite header.
- **Your users' data sits at Cloudflare, unencrypted by this app.** The file holds emails, password hashes, profiles and messages. If you run a public instance, say so in your privacy policy.
- **Sleep.** A free Render service sleeps after 15 minutes idle and takes about a minute to wake (Render docs: spin-down after 15 minutes; the wake time figure comes from earlier research notes in `docs/research/supply-and-autonomy.md`, not from the page read today). Timers (digests, job scans, autopilot, mail retries) do not run while it sleeps.
- **Instance hours.** 750 free instance hours a month per workspace; when used up, Render suspends all free web services until the next month.

### What was verified here, and what was not

Verified on the author's machine (`server/src/backup.worker.test.ts`): the Worker's request handler, called directly with a Map standing in for KV, works with the server's real `backupAndUpload` and `restoreIfMissing`: first boot gets 404 and starts fresh, an upload is stored, an empty disk restores a database that opens and carries the data, a wrong token and a non-SQLite upload are refused, a bad `PUT` does not replace the stored copy.

**Not verified:** deploying the Worker to Cloudflare, real KV behaviour (consistency delay, the 10 ms CPU limit when a multi-megabyte body is read), `wrangler` command output, a real Render run with the backup variables, and what Render does on spin-down.

## Other free-ish targets (not set up here)

- Any HTTPS endpoint you control that accepts `PUT` and `GET` with a bearer token works with the same two variables.
- S3, R2 or B2 presigned URLs: as I understand S3-style signing (not read today), a presigned URL is valid for one HTTP method and expires, so one `HD_BACKUP_URL` cannot serve both the upload and the restore. That is why this page uses a Worker. Not tried.

## Where the data survives without any of this

| Where | Disk | Cost | Notes |
|---|---|---|---|
| Your own machine, Raspberry Pi | yes | hardware | `docker compose up -d --build` or `npm start` |
| Oracle Cloud Always Free | yes | free | Oracle may reclaim idle instances; see `deploy/oracle/cloud-init.yaml` and `docs/DEPLOY.md` |
| Fly.io | a volume | paid (a volume and a small machine cost money; see the notes at the top of `fly.toml`) | Run exactly one machine. Still set `HD_BACKUP_URL`: a Fly volume is one host, not replicated |
| Render paid | disk | paid | `plan: starter` plus a disk, see `render.yaml` |

## Docker

`docker-compose.yml` runs the image with a named volume at `/data`, port 8787 and every setting above as an optional variable. The workflow `.github/workflows/docker.yml` builds the same `Dockerfile`, starts it, checks `/api/health`, and then pushes `ghcr.io/<owner>/<repo>` on pushes to `main` and on `v*` tags. **Neither Docker nor that workflow has been run by the author**; the first run on GitHub is the test. New GitHub packages are private until you make the package public in its settings.

## Sources read on 2026-12-04

- https://render.com/docs/free
- https://render.com/docs/deploys
- https://developers.cloudflare.com/kv/platform/limits/
- https://developers.cloudflare.com/kv/api/write-key-value-pairs/
- https://developers.cloudflare.com/kv/api/read-key-value-pairs/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/workers/wrangler/configuration/
- https://developers.cloudflare.com/workers/wrangler/commands/kv/
- https://developers.cloudflare.com/workers/wrangler/commands/workers/
- https://developers.cloudflare.com/r2/pricing/
