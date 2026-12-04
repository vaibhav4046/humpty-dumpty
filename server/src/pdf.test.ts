import assert from 'node:assert/strict';
import test from 'node:test';
import { textToPdf } from './pdf.ts';

/** A tiny independent PDF reader for the tests: header, startxref, xref offsets that really point at "n 0 obj", and Tj text. */
function parse(buf: Buffer) {
  const s = buf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4\n'), 'header');
  assert.ok(s.trimEnd().endsWith('%%EOF'), 'EOF marker');
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(s)![1]);
  assert.equal(s.slice(startxref, startxref + 4), 'xref', 'startxref points at the xref table');
  const m = /xref\n0 (\d+)\n([\s\S]*?)trailer\n<< \/Size (\d+) \/Root 1 0 R/.exec(s.slice(startxref))!;
  const count = Number(m[1]);
  assert.equal(count, Number(m[3]), 'trailer /Size matches the xref count');
  const entries = m[2].split('\n').filter(Boolean);
  assert.equal(entries.length, count); assert.equal(entries[0], '0000000000 65535 f ');
  entries.slice(1).forEach((e, i) => {
    assert.match(e, /^\d{10} 00000 n $/);
    const off = Number(e.slice(0, 10));
    assert.ok(s.startsWith(`${i + 1} 0 obj\n`, off), `object ${i + 1} is at byte ${off}`);
  });
  const pages = [...s.matchAll(/\/Type \/Page \//g)].length;
  assert.equal(Number(/\/Count (\d+)/.exec(s)![1]), pages);
  const text: string[] = [];
  for (const t of s.matchAll(/\((?:[^()\\]|\\.)*\) Tj/g)) text.push(t[0].slice(1, -4).replace(/\\([()\\])/g, '$1').replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))));
  // every stream /Length is exact
  for (const st of s.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)) assert.equal(Buffer.byteLength(st[2], 'latin1'), Number(st[1]));
  return { s, pages, text };
}

test('a short CV is a valid one-page PDF: header, xref, trailer and the text can be read back', () => {
  const cv = 'MARISOL QUENNELL\nSenior Frontend Engineer · Leeds\n\nSUMMARY\nSenior Frontend Engineer with 8 years of experience.\n\nSKILLS\nRelevant to this role: React, TypeScript\n\nHIGHLIGHTS\n- Led a team of four\n- Built the checkout design system';
  const { pages, text, s } = parse(textToPdf(cv, 'CV - Frontend Engineer at Globex'));
  assert.equal(pages, 1);
  assert.ok(text.includes('MARISOL QUENNELL')); assert.ok(text.includes('Led a team of four')); assert.ok(text.includes('Senior Frontend Engineer with 8 years of experience.'));
  assert.ok(text.includes('SUMMARY') && text.includes('SKILLS') && text.includes('HIGHLIGHTS'));
  assert.match(s, /\/Title \(CV - Frontend Engineer at Globex\)/);
  assert.match(s, /\/BaseFont \/Helvetica-Bold/);
});

test('long text wraps inside the margins and flows onto more pages, losing nothing', () => {
  const para = Array.from({ length: 800 }, (_, i) => `word${i}`).join(' ');
  const { pages, text } = parse(textToPdf(`TITLE\n${para}\n\n${para}`, 't'));
  assert.ok(pages >= 3, `pages ${pages}`);
  assert.equal(text.join(' ').split(/\s+/).filter((w) => w.startsWith('word')).length, 1600);
  assert.ok(text.every((l) => l.length < 120), 'no line is absurdly long');
});

test('special characters are escaped; curly quotes, dashes and accents survive; unknown glyphs become "?"', () => {
  const { text } = parse(textToPdf('T\nParens (nested (deep)) and back\\slash; café – “quoted” – 日本', 't'));
  assert.ok(text.some((l) => l.includes('Parens (nested (deep)) and back\\slash')));
  const line = text.find((l) => l.includes('caf'))!;
  assert.ok(line.includes('café') || line.includes('caf\xe9'));
  assert.ok(line.includes('?'), 'a glyph Helvetica cannot show is replaced, not corrupted');
});

test('empty and one-line input still produce a valid file', () => {
  parse(textToPdf('', 'x'));
  assert.equal(parse(textToPdf('Only a title', 'x')).pages, 1);
});

test('a very long unbroken word does not hang or break the file', () => {
  parse(textToPdf(`T\n${'x'.repeat(5000)}`, 't'));
});
