import { describe, expect, it } from 'vitest';
import type { Decision, FedIntro } from '../../api.trust';
import { answerNote, describeDecision, sortIntros } from './privacyLogic';

const dec = (over: Partial<Decision>): Decision => ({
  id: 1, ts: '2026-12-04T10:00:00Z', kind: 'match.scored', subject: 'u', actor: 'system', ref: 'matches', automated: true, inputs: {}, reasons: [], outcome: {}, yourPart: 'subject', ...over,
});
const intro = (over: Partial<FedIntro>): FedIntro => ({
  id: 'fi_1', direction: 'in', status: 'requested', peer: null, role: { title: 'Dev', company: 'Acme', ref: 'r' }, pitch: '', createdAt: '2026-12-01T00:00:00Z', decidedAt: null, contact: null, ...over,
});

describe('describeDecision', () => {
  it('writes fit and rank in plain words and keeps the reasons', () => {
    const v = describeDecision(dec({ kind: 'shortlist.produced', inputs: { rank: 2, of: 7 }, outcome: { score: 71, fit: 'Strong' }, reasons: ['skills match'], howToOverride: 'Switch off discoverable.' }));
    expect(v.title).toBe('You were placed on an employer shortlist');
    expect(v.facts).toEqual(['Fit: Strong (score 71)', 'Rank 2 of 7']);
    expect(v.reasons).toEqual(['skills match']);
    expect(v.howToOverride).toBe('Switch off discoverable.');
  });
  it('flags person-made choices as not automated and reads a vote', () => {
    const v = describeDecision(dec({ kind: 'override.job_vote', automated: false, outcome: { vote: -1 } }));
    expect(v.automated).toBe(false);
    expect(v.facts).toContain('Vote: down');
  });
  it('never hides an unknown kind', () => { expect(describeDecision(dec({ kind: 'brand.new' })).title).toBe('brand.new'); });
});

describe('sortIntros', () => {
  it('puts requests waiting for an answer first, then newest first, without mutating', () => {
    const list = [intro({ id: 'a', status: 'accepted', createdAt: '2026-12-03T00:00:00Z' }), intro({ id: 'b', status: 'requested', createdAt: '2026-12-01T00:00:00Z' }), intro({ id: 'c', status: 'declined', createdAt: '2026-12-04T00:00:00Z' })];
    expect(sortIntros(list).map((i) => i.id)).toEqual(['b', 'c', 'a']);
    expect(list.map((i) => i.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('answerNote', () => {
  it('says nothing is shared before a yes', () => { expect(answerNote(intro({}))).toMatch(/Nothing about you has been shared/); });
  it('is honest when the answer has not reached the other server', () => {
    expect(answerNote(intro({ status: 'accepted', answerDelivered: false }))).toMatch(/have not reached/);
    expect(answerNote(intro({ status: 'accepted', answerDelivered: true }))).toMatch(/were sent/);
    expect(answerNote(intro({ status: 'declined', answerDelivered: true }))).toBe('You declined. Nothing was shared.');
  });
});
