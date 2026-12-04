import { isIP } from 'node:net';

/** IPv4 ranges a server-side request must never reach: loopback, private, link-local (cloud metadata), CGNAT, reserved, multicast. [base, prefix bits] */
const V4_BLOCKED: Array<[number, number]> = [
  [0x00000000, 8], [0x0a000000, 8], [0x64400000, 10], [0x7f000000, 8], [0xa9fe0000, 16], [0xac100000, 12],
  [0xc0000000, 24], [0xc0000200, 24], [0xc0a80000, 16], [0xc6120000, 15], [0xc6336400, 24], [0xcb007100, 24],
  [0xe0000000, 4], [0xf0000000, 4],
  [0xa83f8110, 32], // 168.63.129.16, the Azure host endpoint
];

const v4ToInt = (ip: string): number | null => {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
};

const blockedV4 = (n: number): boolean => V4_BLOCKED.some(([base, bits]) => bits === 32 ? n === base : (n >>> (32 - bits)) === (base >>> (32 - bits)));

/** Expands any IPv6 text form (compressed, with an embedded dotted IPv4) into 8 hextets, or null when it is not an IPv6 address. */
function v6Hextets(ip: string): number[] | null {
  let s = ip.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const n = v4ToInt(dotted[1]);
    if (n === null) return null;
    s = `${s.slice(0, -dotted[1].length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array<string>(fill).fill('0'), ...tail];
  const out = all.map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN));
  return out.length === 8 && out.every((n) => !Number.isNaN(n)) ? out : null;
}

/**
 * true for anything that is not a plain public unicast address. An address this cannot parse counts as private, so a new or odd
 * notation fails closed. IPv4-mapped (::ffff:a.b.c.d and its hex form), NAT64 (64:ff9b::/96) and 6to4 (2002::/16) are judged by the
 * IPv4 address they carry.
 */
export function isPrivateIp(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '');
  if (isIP(bare) === 4) { const n = v4ToInt(bare); return n === null || blockedV4(n); }
  const h = v6Hextets(bare);
  if (!h) return true;
  const embedded = (a: number, b: number): number => ((a << 16) | b) >>> 0;
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0)) return blockedV4(embedded(h[6], h[7])); // ::ffff:v4 and ::v4 (also ::, ::1)
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) return blockedV4(embedded(h[6], h[7]));
  if (h[0] === 0x2002) return blockedV4(embedded(h[1], h[2]));
  if ((h[0] & 0xfe00) === 0xfc00 || (h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0 || (h[0] & 0xff00) === 0xff00) return true; // ULA, link-local, site-local, multicast
  return h.every((x) => x === 0) || (h.slice(0, 7).every((x) => x === 0) && h[7] === 1);
}
