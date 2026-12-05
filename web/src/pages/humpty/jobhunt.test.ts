import { describe, expect, it } from 'vitest';
import { allBullets } from './CvImport';
import { CV_FILE_MAX_BYTES, cvKind, readCvFile, tidyCvText } from './cvFile';
import type { CvLoaders } from './cvFile';
import { withBullets } from './profileLogic';
import { fromDateInput, timeline, toDateInput } from './trackerLogic';

const CV = 'Senior Backend Engineer, Acme 2021 - Present\n▪ Cut checkout latency by 40% by moving payments to Go\n●Led the Kafka migration across four teams\nSkills: Go, Kafka';
const fake = (out: string, seen: string[] = []): CvLoaders => ({
  pdf: async () => { seen.push('pdf'); return out; },
  docx: async () => { seen.push('docx'); return out; },
});

describe('CV files are read in the browser', () => {
  it('knows which files it can read', () => {
    expect(['a.PDF', 'b.docx', 'c.txt', 'd.md', 'e.doc', 'f'].map(cvKind)).toEqual(['pdf', 'docx', 'text', 'text', null, null]);
  });
  it('routes pdf and docx to their readers and tidies bullets', async () => {
    const seen: string[] = [];
    const pdf = await readCvFile(new File(['%PDF'], 'cv.pdf'), fake(CV, seen));
    const docx = await readCvFile(new File(['PK'], 'cv.docx'), fake(CV, seen));
    expect(seen).toEqual(['pdf', 'docx']);
    expect(pdf).toContain('• Cut checkout latency');
    expect(pdf).toContain('• Led the Kafka migration');
    expect(docx).toBe(pdf);
  });
  it('reads plain text files directly', async () => {
    expect(await readCvFile(new File([CV], 'cv.txt'), fake('unused'))).toContain('Senior Backend Engineer');
  });
  it('refuses unknown types, huge files, unreadable files and near-empty text with a plain reason', async () => {
    await expect(readCvFile(new File(['x'], 'cv.doc'), fake(CV))).rejects.toThrow(/\.docx or PDF/);
    const big = new File(['x'], 'cv.pdf');
    Object.defineProperty(big, 'size', { value: CV_FILE_MAX_BYTES + 1 });
    await expect(readCvFile(big, fake(CV))).rejects.toThrow(/over 5 MB/);
    await expect(readCvFile(new File(['x'], 'cv.pdf'), { pdf: async () => { throw new Error('bad'); }, docx: async () => '' })).rejects.toThrow(/Could not read that PDF/);
    await expect(readCvFile(new File(['x'], 'cv.pdf'), fake('  hi  '))).rejects.toThrow(/scanned image/);
  });
  it('caps text at what the server accepts', () => expect(tidyCvText('a'.repeat(40000)).length).toBe(30000));
});

describe('achievement lines', () => {
  it('pre-ticks every line from the preview', () => {
    expect(allBullets([{ title: 'A', company: '', period: '2020', bullets: ['x1', 'x2'] }, { title: 'B', company: '', period: '2019' }])).toEqual(['x1', 'x2']);
    expect(allBullets(undefined)).toEqual([]);
  });
  it('edits one role\'s lines without touching the others; empty removes them', () => {
    const roles = [{ title: 'A', company: 'X', period: '1', bullets: ['old'] }, { title: 'B', company: 'Y', period: '2', bullets: ['keep'] }];
    expect(withBullets(roles, 0, '- New line one\n\n• New line one\nsecond')).toEqual([{ title: 'A', company: 'X', period: '1', bullets: ['New line one', 'second'] }, roles[1]]);
    expect(withBullets(roles, 0, '  ')[0]).toEqual({ title: 'A', company: 'X', period: '1' });
    expect(roles[0].bullets).toEqual(['old']);
  });
});

describe('tracker dates', () => {
  it('round-trips the date input in UTC and clears on empty', () => {
    expect(toDateInput('2026-12-12T09:00:00.000Z')).toBe('2026-12-12');
    expect(toDateInput(null)).toBe('');
    expect(fromDateInput('2026-12-12')).toBe('2026-12-12T09:00:00.000Z');
    expect(fromDateInput('')).toBeNull();
  });
  it('says when you applied and when to follow up', () => {
    const f = (iso: string) => iso.slice(0, 10);
    expect(timeline({ appliedAt: '2026-12-01T00:00:00Z', nextActionAt: '2026-12-08T00:00:00Z', followUpDue: false }, f)).toBe('applied 2026-12-01 · follow up 2026-12-08');
    expect(timeline({ appliedAt: null, nextActionAt: '2026-12-08T00:00:00Z', followUpDue: true }, f)).toBe('follow-up due since 2026-12-08');
  });
});

describe('intro stage label', () => {
  it('names the employer stage in plain words', async () => {
    const { stageLabel } = await import('./Intros');
    expect(stageLabel('interview')).toBe('employer: interviewing');
    expect(stageLabel('withdrawn')).toBe('you withdrew');
    expect(stageLabel('some_new_stage')).toBe('employer: some new stage');
  });
});
