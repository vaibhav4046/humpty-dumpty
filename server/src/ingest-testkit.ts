import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Job } from '../../shared/types.ts';
import { Polite } from './ingest/http.ts';
import type { HttpFn, HttpOpts, HttpResult } from './ingest/http.ts';

// Shared helpers for the ingest tests: saved fixtures and a fake network. Nothing here touches the real network.

const dir = fileURLToPath(new URL('./fixtures/', import.meta.url));
export const fixtureText = (name: string): string => readFileSync(dir + name, 'utf8');
export const fixture = (name: string): unknown => JSON.parse(fixtureText(name));

export const ok = (body: string | object): HttpResult => ({ status: 200, body: typeof body === 'string' ? body : JSON.stringify(body), retryAfterMs: null, location: null });
export const status = (code: number, extra: Partial<HttpResult> = {}): HttpResult => ({ status: code, body: '', retryAfterMs: null, location: null, ...extra });

export type Route = HttpResult | ((url: string, o?: HttpOpts) => HttpResult | Promise<HttpResult>);
export interface FakeNet { http: HttpFn; calls: string[]; callsTo(part: string): number; set(match: string, r: Route): void }

/** Routes match by substring, longest first. An unrouted URL answers 404 and is still recorded. */
export function fakeNet(routes: Record<string, Route> = {}): FakeNet {
  const table = new Map(Object.entries(routes));
  const calls: string[] = [];
  const http: HttpFn = async (url, o) => {
    calls.push(url);
    const hit = [...table.keys()].filter((k) => url.includes(k)).sort((a, b) => b.length - a.length)[0];
    if (hit === undefined) return status(404);
    const r = table.get(hit)!;
    return typeof r === 'function' ? r(url, o) : r;
  };
  return { http, calls, callsTo: (part) => calls.filter((u) => u.includes(part)).length, set: (m, r) => void table.set(m, r) };
}

/** A Polite with no waiting, for tests that are not about timing. */
export const quickPolite = (http: HttpFn): Polite => new Polite(http, { gapMs: 0, jitterMs: 0, sleep: async () => undefined });

export function mkJob(over: Partial<Job> = {}): Job {
  return {
    id: 'j1', title: 'Backend Engineer', company: 'Acme', description: 'Backend Engineer. Python and AWS.', skills: ['Python'], seniority: 'mid',
    location: 'Berlin', remote: 'hybrid', salaryMin: null, salaryMax: null, currency: 'EUR', source: 'greenhouse:acme', url: 'https://boards.greenhouse.io/acme/jobs/1',
    postedAt: '2026-11-01T00:00:00.000Z', ...over,
  };
}
