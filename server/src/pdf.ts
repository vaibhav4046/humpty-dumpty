// A small, dependency-free PDF writer: A4, text only, the built-in Helvetica fonts (no embedding, so any reader opens it).
// It turns the plain-text drafts from tailor.ts into a valid PDF 1.4 file: header, numbered objects, a correct xref table and trailer.
// ponytail: Latin-1 / Windows-1252 text only (anything else prints as "?"), no links, no images, no compression.
// Upgrade path for non-Latin names: embed a TrueType subset.

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 56;
const SIZE = { body: 10.5, head: 11.5, title: 17 };
const LEADING = 1.4;

// Helvetica advance widths (per 1000 em) for ASCII 32..126, from the standard AFM.
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
// Windows-1252 code points outside Latin-1 that are common in CVs: en/em dash, curly quotes, bullet, euro, ellipsis.
const CP1252: Record<number, number> = { 0x2013: 0x96, 0x2014: 0x97, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x20ac: 0x80, 0x2026: 0x85 };
const EXTRA_W: Record<number, number> = { 0x96: 556, 0x97: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x80: 556, 0x85: 1000 };

const toCode = (ch: string): number => { const c = ch.codePointAt(0)!; return c >= 32 && c <= 126 ? c : c >= 0xa0 && c <= 0xff ? c : CP1252[c] ?? 63; };
const widthOf = (code: number): number => (code >= 32 && code <= 126 ? W[code - 32] : EXTRA_W[code] ?? 556);
const textWidth = (s: string, size: number, bold: boolean): number => {
  let w = 0;
  for (const ch of s) w += widthOf(toCode(ch));
  return (w * size * (bold ? 1.06 : 1)) / 1000; // Helvetica-Bold is a little wider; this slight over-estimate keeps lines inside the margin
};

/** PDF literal string in the file's single-byte encoding: escape \ ( ) and write anything unusual as an octal code. */
const literal = (s: string): string => '(' + [...s].map((ch) => {
  const c = toCode(ch);
  return c === 0x5c || c === 0x28 || c === 0x29 ? `\\${String.fromCharCode(c)}` : c > 126 ? `\\${c.toString(8).padStart(3, '0')}` : String.fromCharCode(c);
}).join('') + ')';

type Style = 'title' | 'head' | 'body' | 'bullet' | 'blank';
interface Line { text: string; style: Style; x: number }

function wrap(text: string, style: Exclude<Style, 'blank'>, width: number): string[] {
  const size = style === 'title' ? SIZE.title : style === 'head' ? SIZE.head : SIZE.body;
  const bold = style === 'title' || style === 'head';
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && textWidth(next, size, bold) > width) { out.push(cur); cur = word; } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/** First line is the title; ALL-CAPS short lines are section headings; "- " lines are bullets; blank lines are spacing. */
function layout(text: string): Line[] {
  const lines: Line[] = [];
  const full = PAGE_W - 2 * MARGIN;
  text.split('\n').forEach((raw, i) => {
    const t = raw.replace(/\t/g, ' ').trimEnd();
    if (!t.trim()) { lines.push({ text: '', style: 'blank', x: MARGIN }); return; }
    if (i === 0) { for (const l of wrap(t, 'title', full)) lines.push({ text: l, style: 'title', x: MARGIN }); return; }
    if (/^[A-Z][A-Z &/-]{2,30}$/.test(t.trim())) { lines.push({ text: '', style: 'blank', x: MARGIN }); lines.push({ text: t.trim(), style: 'head', x: MARGIN }); return; }
    const bullet = /^\s*[-*•]\s+/.test(t);
    const body = t.replace(/^\s*[-*•]\s+/, '');
    wrap(body, bullet ? 'bullet' : 'body', full - (bullet ? 14 : 0)).forEach((l, k) => lines.push({ text: l, style: bullet && k === 0 ? 'bullet' : 'body', x: MARGIN + (bullet ? 14 : 0) }));
  });
  return lines;
}

const num = (n: number): string => (Math.round(n * 100) / 100).toString();

function pageStream(lines: Line[]): string {
  let y = PAGE_H - MARGIN;
  const ops: string[] = [];
  for (const l of lines) {
    const size = l.style === 'title' ? SIZE.title : l.style === 'head' ? SIZE.head : SIZE.body;
    y -= size * LEADING;
    if (l.style === 'blank') continue;
    const font = l.style === 'title' || l.style === 'head' ? 'F2' : 'F1';
    if (l.style === 'bullet') ops.push(`BT /F1 ${SIZE.body} Tf ${num(MARGIN + 2)} ${num(y)} Td ${literal('•')} Tj ET`);
    ops.push(`BT /${font} ${size} Tf ${num(l.x)} ${num(y)} Td ${literal(l.text)} Tj ET`);
  }
  return ops.join('\n');
}

function paginate(lines: Line[]): Line[][] {
  const pages: Line[][] = [[]];
  let y = PAGE_H - MARGIN;
  for (const l of lines) {
    const size = l.style === 'title' ? SIZE.title : l.style === 'head' ? SIZE.head : SIZE.body;
    if (y - size * LEADING < MARGIN) { pages.push([]); y = PAGE_H - MARGIN; if (l.style === 'blank') continue; }
    y -= size * LEADING;
    pages[pages.length - 1].push(l);
  }
  return pages;
}

/** Plain text in, PDF bytes out. `title` goes in the document info; the first text line is printed as the heading. */
export function textToPdf(text: string, title: string): Buffer {
  const pages = paginate(layout(text));
  // object numbers: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, 5 info, then (page, content) pairs
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ');
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objs[5] = `<< /Title ${literal(title.slice(0, 120))} /Producer ${literal('Humpty & Dumpty')} /Creator ${literal('Humpty & Dumpty (draft)')} >>`;
  pages.forEach((p, i) => {
    const stream = pageStream(p);
    objs[6 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`;
    objs[7 + i * 2] = `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });

  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  for (let n = 1; n < objs.length; n++) {
    offsets[n] = Buffer.byteLength(out, 'latin1');
    out += `${n} 0 obj\n${objs[n]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objs.length; n++) out += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
