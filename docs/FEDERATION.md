# Federation (protocol `humpty-federation/1`)

Two Humpty & Dumpty servers can share open roles and anonymised candidate cards, and one server can ask a candidate on another server for an introduction. Nothing is shared unless an admin adds the other server and, for people, the person turned on a second opt-in. Federation is on by default; `HD_FEDERATION=off` turns the feed, the inbox and the pulling off.

This is a small, two-party-at-a-time protocol, not a social network. There is no discovery service and no relaying: a server only talks to the peers its own admin added.

## What a server publishes

`GET /.well-known/humpty-federation.json?page=N` (N from 0, 50 roles and 50 cards a page, at most 20 pages). Public, rate limited, `cache-control: no-store`. The document is signed.

```
{ protocol, instance: { id, publicKey, name, baseUrl }, generatedAt, page, pages,
  roles: [ { id, title, company, location, remote, seniority, skills, salaryMin, salaryMax, currency, postedAt, sourceUrl, excerpt, claimed } ],
  cards: [ { id, seniority, yearsExperience, skills, industries, location, remotePref, openness } ],
  signature }
```

- **Roles**: open roles from claimed company boards and roles an employer listed directly. Never aggregator rows, never demo rows, never roles that were themselves imported from a peer (no re-publishing, so nothing is copied around a chain of servers).
- **Cards**: one per person who is discoverable AND turned on "share across instances" AND is not "not looking". The fields are a whitelist: seniority, whole years of experience, up to 12 skills, up to 5 industries, a coarse location, remote preference and openness. There is no name, email, headline, summary, employer, pay, goals, dealbreakers or CV text. The card id is an HMAC of the person id under this server's private key, so a peer cannot link a card to an account or to the same person on another server.
- **Coarse location** is the last comma-separated part of what the person wrote ("Leeds, United Kingdom" becomes "United Kingdom"). A person who wrote only "Leeds" is published as "Leeds". That is the limit of "coarse".

## Identity and trust

- On first use a server generates an Ed25519 key pair (`node:crypto`) and keeps it in the `kv` table (`fed:identity`). It is part of every database backup. Treat a backup as secret.
- The instance id is `hdf_` plus the first 32 hex characters of the SHA-256 of the public key, so id and key cannot be separated.
- Signatures are Ed25519 over canonical JSON (keys sorted, no whitespace), base64url.
- **Peers are an allowlist.** An admin adds a peer by its base URL (`POST /api/admin/federation/peers {url}`). The first valid signed feed pins the peer's key (trust on first use). A later feed signed by a different key is refused; the admin has to remove the peer and add it again to accept a new key. Messages to the inbox from an instance that is not a peer get 403.
- TLS only protects the transport. The signature, not the certificate, is what says a feed or message came from that instance.

## Pulling

Every `HD_FEDERATION_HOURS` hours (default 6, `0` disables the timer; the first pull is 30 seconds after start) the server pulls each peer, and an admin can pull now with `POST /api/admin/federation/sync {peerId?}`. A cron job can call that endpoint instead of the timer. Pulls are polite: one request at a time per host with a gap, a 10 second timeout and a 1 MB cap per page.

A feed is rejected, and nothing from it is kept, if any of these is false: the instance id matches the public key; the key matches the pinned one; the signature verifies; the page validates against the schema (sizes, enums, counts); `generatedAt` is within 10 minutes of the local clock (so an old signed page cannot bring back closed roles or withdrawn consent).

Fetching refuses non-https URLs (http only for localhost, and only when tests switch it on), URLs with credentials, hosts that resolve to private or loopback addresses (the same guard as board adoption), and redirects.

What a successful pull does:

- **Roles** become rows in `jobs` with source `fed:<instance>`, id `fed_<instance>_<remote id>`, label "Shared by <host>" and a link back to the original posting (else to the peer's own page for the role). They are remote-origin: there is no `roles` row, so nothing in this server's UI or API can edit them; they are never published again; they rank below company and ATS copies when duplicates are merged. They show up in candidates' matches like any other job. A role that disappears from the peer's feed is closed at the next pull.
- **Cards** are kept in `fed_cards`, replaced on every pull; a card that is gone from the feed is deleted. An employer can match their roles against them (`GET /api/federation/roles/:roleId/candidates`, blind: there is nothing to reveal).

## Introductions

An intro never moves a candidate's contact until the candidate says yes on their own server.

1. Employer on server B picks a card from A and calls `POST /api/federation/roles/:roleId/candidates/:cardId/intro`. B stores a request and POSTs a signed `intro.request` to A's `POST /api/federation/inbox`.
2. A checks, in this order: the envelope shape; that it is addressed to A; that the sender is a peer; the signature; the timestamp (within 5 minutes); the nonce (never seen from this sender before, else 409); then the content. The card id is resolved to a person and the person's eligibility is checked at that moment (discoverable AND shares AND not "not looking"). A withdrawn consent therefore stops requests at once, whatever copy B still holds. A request for an unknown or ineligible card gets the same 404 "gone".
3. A emails the person (pitch kind) and shows the request in `GET /api/federation/intros`. At most 25 requests can wait per person.
4. The person answers with `POST /api/federation/intros/:id/decide {accept}`. A stores the answer first, then sends a signed `intro.answer` to B. If B cannot be reached the answer is retried at every sync (`retryAnswers`).
5. On `accept` the answer carries the person's name and email; B stores them and emails the employer. On `decline` nothing is sent beyond the decision. B only accepts an answer to a request it made, from the peer it asked, with a valid signature.

Envelope (both directions):

```
{ protocol, type: "intro.request" | "intro.answer", from, to, nonce (32 hex), ts, body, signature }
request body: { requestId, cardId, role: { ref, title, company }, pitch }
answer body:  { requestId, decision: "accept" | "decline", contact?: { name, email } }
```

Replay protection: the nonce table keeps nonces for 15 minutes; messages older than 5 minutes are refused anyway.

## Endpoints

| Endpoint | Who |
|---|---|
| `GET /.well-known/humpty-federation.json?page=` | anyone |
| `POST /api/federation/inbox` | peers (signature checked) |
| `GET`/`POST /api/federation/consent` | candidate: the second opt-in `{share}` |
| `GET /api/federation/intros`, `POST /api/federation/intros/:id/decide` | candidate (requests in), employer (requests out) |
| `GET /api/federation/roles/:roleId/candidates` | employer |
| `POST /api/federation/roles/:roleId/candidates/:cardId/intro` | verified employer |
| `GET /api/admin/federation`, `POST /api/admin/federation/peers`, `DELETE /api/admin/federation/peers/:id`, `POST /api/admin/federation/sync` | server admin |

Settings: `HD_FEDERATION=off`, `HD_FEDERATION_HOURS` (default 6), `HD_INSTANCE_NAME` (shown to peers; default is the host of `HD_PUBLIC_URL`).

## What this does not do

- **A peer's admin can lie.** A signed feed proves who sent it, not that the roles are real or the employer exists. A peer can publish fake roles or fake cards. Add only servers whose admin you trust.
- **Consent lag.** Turning "share across instances" off removes the card from this server's feed immediately and blocks new intro requests immediately. Other servers drop their copy at their next pull (up to `HD_FEDERATION_HOURS`), and they cannot use it to reach the person in the meantime.
- **Released contact stays released.** After a yes, the employer's server holds the name and email. Erasing the account here deletes this server's records of the intro; it cannot delete the copy on the other server. The person should be told that before accepting; the API lists what will be shared (`willShare`: name, email); there is no web screen for federated intros yet.
- Key rotation is not supported yet (remove and re-add the peer). Authentication of the admin who adds a peer is the server's normal admin check.
- No federation of accounts, messages, or pipelines. Roles and cards only.
- Verified against two in-process instances wired through a fake network (`server/src/federation.test.ts`). It has not been run between two real servers over real TLS.
