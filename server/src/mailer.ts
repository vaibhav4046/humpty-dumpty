import { randomUUID } from 'node:crypto';
import { connect as netConnect } from 'node:net';
import type { Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { TLSSocket } from 'node:tls';
import { config } from './config.ts';
import type { Db } from './db.ts';

/**
 * Minimal SMTP client (no dependency): implicit TLS (smtps://), STARTTLS, AUTH PLAIN/LOGIN, UTF-8 bodies.
 * Verified here only against a local fake server; real providers are untested.
 */

export interface SmtpTarget { host: string; port: number; secure: boolean; user: string; pass: string }
export interface Mail { from: string; to: string; subject: string; body: string }

export function parseSmtpUrl(raw: string): SmtpTarget | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'smtp:' && u.protocol !== 'smtps:') return null;
    const secure = u.protocol === 'smtps:';
    return { host: u.hostname, port: Number(u.port) || (secure ? 465 : 587), secure, user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) };
  } catch {
    return null;
  }
}

export const mailEnabled = (): boolean => parseSmtpUrl(config.smtpUrl) !== null;

/** Header values never carry CR/LF, so a name or subject cannot inject extra headers. */
const clean = (s: string): string => s.replace(/[\r\n]+/g, ' ').trim();
const encodeHeader = (s: string): string => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const addrOf = (s: string): string => (/<([^>]+)>/.exec(s)?.[1] ?? s).trim();

export function buildMessage(m: Mail, now = new Date()): string {
  const from = clean(m.from);
  const body = Buffer.from(m.body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  return [
    `From: ${from}`, `To: ${clean(m.to)}`, `Subject: ${encodeHeader(clean(m.subject))}`, `Date: ${now.toUTCString()}`,
    `Message-ID: <${randomUUID()}@${addrOf(from).split('@')[1] ?? 'localhost'}>`, 'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body, '',
  ].join('\r\n');
}

class Wire {
  private buf = '';
  private waiters: Array<(l: string) => void> = [];
  private lines: string[] = [];
  private err: Error | null = null;
  private failers: Array<(e: Error) => void> = [];
  sock: Socket | TLSSocket;

  constructor(sock: Socket | TLSSocket) {
    this.sock = sock;
    this.attach(sock);
  }

  private attach(s: Socket | TLSSocket): void {
    s.setEncoding('utf8');
    s.on('data', (d: string) => {
      this.buf += d;
      let i: number;
      while ((i = this.buf.indexOf('\r\n')) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 2);
        const w = this.waiters.shift();
        if (w) w(line); else this.lines.push(line);
      }
    });
    const fail = (e: Error): void => { this.err = e; for (const f of this.failers.splice(0)) f(e); };
    s.on('error', fail);
    s.on('close', () => fail(new Error('connection closed')));
    s.setTimeout(20000, () => fail(new Error('smtp timeout')));
  }

  swap(s: Socket | TLSSocket): void {
    this.sock = s;
    this.buf = '';
    this.lines = [];
    this.attach(s);
  }

  private line(): Promise<string> {
    if (this.err) return Promise.reject(this.err);
    const l = this.lines.shift();
    if (l !== undefined) return Promise.resolve(l);
    return new Promise((res, rej) => { this.waiters.push(res); this.failers.push(rej); });
  }

  /** Reads one (possibly multi-line) reply. */
  async reply(): Promise<{ code: number; lines: string[] }> {
    const lines: string[] = [];
    for (;;) {
      const l = await this.line();
      lines.push(l);
      if (l.length < 4 || l[3] !== '-') return { code: Number(l.slice(0, 3)), lines };
    }
  }

  async cmd(text: string, ok: number[]): Promise<string[]> {
    this.sock.write(`${text}\r\n`);
    const r = await this.reply();
    if (!ok.includes(r.code)) throw new Error(`smtp ${r.code}: ${r.lines.join(' ').slice(0, 200)}`);
    return r.lines;
  }
}

const isLocal = (h: string): boolean => h === 'localhost' || h === '127.0.0.1' || h === '::1';

export async function sendSmtp(target: SmtpTarget, mail: Mail): Promise<void> {
  const sock: Socket | TLSSocket = target.secure
    ? tlsConnect({ host: target.host, port: target.port, servername: target.host })
    : netConnect({ host: target.host, port: target.port });
  const wire = new Wire(sock);
  try {
    const hello = await wire.reply();
    if (hello.code !== 220) throw new Error(`smtp greeting ${hello.code}`);
    const ehlo = async (): Promise<string[]> => wire.cmd('EHLO humpty-dumpty', [250]);
    let caps = (await ehlo()).join(' ').toUpperCase();
    let encrypted = target.secure;
    if (!target.secure && caps.includes('STARTTLS')) {
      await wire.cmd('STARTTLS', [220]);
      const upgraded = tlsConnect({ socket: wire.sock as Socket, servername: target.host });
      await new Promise<void>((res, rej) => { upgraded.once('secureConnect', res); upgraded.once('error', rej); });
      wire.swap(upgraded);
      encrypted = true;
      caps = (await ehlo()).join(' ').toUpperCase();
    }
    if (target.user) {
      if (!encrypted && !isLocal(target.host)) throw new Error('refusing to send SMTP credentials without TLS');
      if (caps.includes('AUTH') && caps.includes('PLAIN')) {
        await wire.cmd(`AUTH PLAIN ${Buffer.from(`\0${target.user}\0${target.pass}`, 'utf8').toString('base64')}`, [235]);
      } else {
        await wire.cmd('AUTH LOGIN', [334]);
        await wire.cmd(Buffer.from(target.user).toString('base64'), [334]);
        await wire.cmd(Buffer.from(target.pass).toString('base64'), [235]);
      }
    }
    await wire.cmd(`MAIL FROM:<${addrOf(clean(mail.from))}>`, [250]);
    await wire.cmd(`RCPT TO:<${addrOf(clean(mail.to))}>`, [250, 251]);
    await wire.cmd('DATA', [354]);
    wire.sock.write(`${buildMessage(mail).replace(/^\./gm, '..')}\r\n.\r\n`);
    const done = await wire.reply();
    if (done.code !== 250) throw new Error(`smtp ${done.code}: ${done.lines.join(' ').slice(0, 200)}`);
    await wire.cmd('QUIT', [221]).catch(() => undefined);
  } finally {
    wire.sock.destroy();
  }
}

// ---------------- queue ----------------

/** Demo/seed addresses must never leave the machine. */
export const isDeliverable = (addr: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr) && !/\.(invalid|test|example|localhost)$/i.test(addr) && !/@example\.(com|org|net)$/i.test(addr);

export const MAX_ATTEMPTS = 5;

type Sender = (target: SmtpTarget, mail: Mail) => Promise<void>;

/** Delivers pending outbox rows. Failures are kept with their error and retried up to MAX_ATTEMPTS. */
export async function deliverPending(db: Db, send: Sender = sendSmtp, target: SmtpTarget | null = parseSmtpUrl(config.smtpUrl)): Promise<{ sent: number; failed: number }> {
  if (!target) return { sent: 0, failed: 0 };
  const rows = db.all<{ id: string; to_addr: string; subject: string; body: string; attempts: number }>(
    "SELECT id, to_addr, subject, body, attempts FROM outbox WHERE status = 'pending' ORDER BY created_at LIMIT 20");
  let sent = 0;
  let failed = 0;
  for (const r of rows) {
    if (!isDeliverable(r.to_addr)) { db.run("UPDATE outbox SET status = 'local', last_error = 'not a deliverable address' WHERE id = ?", r.id); continue; }
    try {
      await send(target, { from: config.mailFrom, to: r.to_addr, subject: r.subject, body: r.body });
      db.run("UPDATE outbox SET status = 'sent', attempts = ?, last_error = '' WHERE id = ?", r.attempts + 1, r.id);
      sent++;
    } catch (e) {
      const attempts = r.attempts + 1;
      db.run('UPDATE outbox SET status = ?, attempts = ?, last_error = ? WHERE id = ?', attempts >= MAX_ATTEMPTS ? 'failed' : 'pending', attempts, (e instanceof Error ? e.message : String(e)).slice(0, 300), r.id);
      failed++;
    }
  }
  return { sent, failed };
}
