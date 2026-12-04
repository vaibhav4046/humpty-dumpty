import { describe, expect, it } from 'vitest';
import type { Health } from '../../api';
import { ago, healthRows, peerState, syncSummary } from './adminLogic';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const health = (over: Partial<Health> = {}): Health => ({ ok: true, llm: { provider: 'none', model: '', available: false, note: '', mode: 'off' }, embeddings: { model: '', available: null }, jobs: 12, candidates: 3, ...over });

describe('ago', () => {
  it('says never for missing or invalid input', () => { expect(ago(null, NOW)).toBe('never'); expect(ago('nope', NOW)).toBe('never'); });
  it('scales units', () => {
    expect(ago('2026-12-04T11:59:40Z', NOW)).toBe('just now');
    expect(ago('2026-12-04T11:30:00Z', NOW)).toBe('30 min ago');
    expect(ago('2026-12-04T09:00:00Z', NOW)).toBe('3 h ago');
    expect(ago('2026-12-01T12:00:00Z', NOW)).toBe('3 d ago');
  });
});

describe('peerState', () => {
  it('a last error beats an old success', () => { expect(peerState({ lastSyncAt: 'x', lastOkAt: 'y', lastError: 'boom' }).tone).toBe('bad'); });
  it('never synced is a warning, synced is good', () => {
    expect(peerState({ lastSyncAt: null, lastOkAt: null, lastError: null }).tone).toBe('warn');
    expect(peerState({ lastSyncAt: 'x', lastOkAt: 'x', lastError: null }).label).toBe('in sync');
  });
});

describe('syncSummary', () => {
  it('names hosts and carries errors', () => {
    const out = syncSummary([{ peerId: 'a', ok: true, roles: 2, cards: 1 }, { peerId: 'b', ok: false, error: 'bad signature' }], [{ id: 'a', host: 'one.example' }, { id: 'b', host: 'two.example' }]);
    expect(out).toEqual(['one.example: 2 roles, 1 candidate cards', 'two.example: failed. bad signature']);
  });
});

describe('healthRows', () => {
  it('is empty until health arrives', () => { expect(healthRows(null)).toEqual([]); });
  it('does not invent backup or admin status the server did not send', () => {
    const rows = healthRows(health(), NOW);
    expect(rows.find((r) => r.label === 'Backup')?.value).toMatch(/does not report/);
    expect(rows.find((r) => r.label === 'Admin account')?.tone).toBe('neutral');
    expect(rows.find((r) => r.label === 'Jobs stored')?.value).toBe('12');
  });
  it('shows what it is told', () => {
    const rows = healthRows({ ...health({ emailConfigured: true }), adminConfigured: true, backup: { enabled: true, lastAt: '2026-12-04T10:00:00Z', lastOk: false } }, NOW);
    expect(rows.find((r) => r.label === 'Backup')).toMatchObject({ tone: 'bad' });
    expect(rows.find((r) => r.label === 'Email')?.value).toBe('configured');
    expect(rows.find((r) => r.label === 'Admin account')?.tone).toBe('good');
  });
});
