// Off-host backup target for Humpty & Dumpty (HD_BACKUP_URL). One Cloudflare Worker, one KV key.
//   PUT  -> stores the request body (must be a SQLite file, at most 25 MiB, the KV value limit)
//   GET  -> returns it, or 404 when nothing has been stored yet (the server treats 404 as "no backup yet")
// Every request needs `Authorization: Bearer <BACKUP_TOKEN>`; the server sends that from HD_BACKUP_TOKEN.
const KEY = 'humpty.db';
const MAX_BYTES = 25 * 1024 * 1024;
const SQLITE_MAGIC = [...'SQLite format 3'].map((c) => c.charCodeAt(0)); // then one zero byte

const sha256 = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

/** Compare digests, not the raw strings, so the comparison time does not depend on how many leading characters match. */
async function sameSecret(a, b) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export default {
  async fetch(request, env) {
    if (!env.BACKUP_TOKEN) return new Response('BACKUP_TOKEN secret is not set', { status: 500 });
    if (!(await sameSecret(request.headers.get('authorization') ?? '', `Bearer ${env.BACKUP_TOKEN}`))) return new Response('unauthorized', { status: 401 });

    if (request.method === 'GET') {
      const data = await env.BACKUP.get(KEY, 'arrayBuffer');
      if (data === null) return new Response('no backup yet', { status: 404 });
      return new Response(data, { headers: { 'content-type': 'application/octet-stream' } });
    }
    if (request.method === 'PUT') {
      const data = await request.arrayBuffer();
      if (data.byteLength > MAX_BYTES) return new Response('backup is over 25 MiB (the KV value limit)', { status: 413 });
      const head = new Uint8Array(data.slice(0, 16));
      if (head.length < 16 || head[15] !== 0 || SQLITE_MAGIC.some((b, i) => head[i] !== b)) return new Response('not a SQLite file', { status: 400 });
      await env.BACKUP.put(KEY, data);
      return new Response('stored', { status: 200 });
    }
    return new Response('method not allowed', { status: 405, headers: { allow: 'GET, PUT' } });
  },
};
