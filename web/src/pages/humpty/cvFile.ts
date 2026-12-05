// Read a CV file IN THE BROWSER: the file itself is never uploaded. Only its text goes into the same paste-and-preview flow,
// where the server reads it once and drops it. PDF and Word readers are loaded only when such a file is chosen.

export const CV_ACCEPT = '.txt,.md,.pdf,.docx';
export const CV_FILE_MAX_BYTES = 5 * 1024 * 1024;
/** what the server accepts for one CV paste */
export const CV_TEXT_LIMIT = 30000;

export type CvKind = 'text' | 'pdf' | 'docx';

export function cvKind(name: string): CvKind | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (ext === 'txt' || ext === 'md') return 'text';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  return null;
}

export interface CvLoaders { pdf(data: ArrayBuffer): Promise<string>; docx(data: ArrayBuffer): Promise<string> }

/** One line per text line in the PDF (pdf.js marks line ends with hasEOL). */
async function pdfText(data: ArrayBuffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, 20); p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    pages.push(content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join(''));
  }
  await task.destroy();
  return pages.join('\n');
}

type Mammoth = { extractRawText(o: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }> };
async function docxText(data: ArrayBuffer): Promise<string> {
  const mod = (await import('mammoth')) as unknown as Mammoth & { default?: Mammoth };
  return (await (mod.default ?? mod).extractRawText({ arrayBuffer: data })).value;
}

export const browserLoaders: CvLoaders = { pdf: pdfText, docx: docxText };

/** Tidy extracted text: unify bullets and spaces, drop empty runs, cap to what the server accepts. */
export function tidyCvText(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(/[ \t ]+/g, ' ').replace(/^ ?[•▪◦‣●○■]\s*/gm, '• ').split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, CV_TEXT_LIMIT);
}

/** FileReader works in every browser (and in tests); the file stays on this device. */
const readAs = <T,>(file: Blob, mode: 'text' | 'buffer'): Promise<T> => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result as T);
  r.onerror = () => reject(r.error ?? new Error('read failed'));
  if (mode === 'text') r.readAsText(file); else r.readAsArrayBuffer(file);
});

/** The text of a chosen CV file, or an Error with a plain-language reason. */
export async function readCvFile(file: File, loaders: CvLoaders = browserLoaders): Promise<string> {
  const kind = cvKind(file.name);
  if (!kind) throw new Error('Choose a .pdf, .docx, .txt or .md file (older .doc files: save as .docx or PDF first).');
  if (file.size > CV_FILE_MAX_BYTES) throw new Error('That file is over 5 MB. A CV is usually much smaller: export it again or paste the text.');
  let text: string;
  try {
    text = kind === 'text' ? await readAs<string>(file, 'text') : await loaders[kind](await readAs<ArrayBuffer>(file, 'buffer'));
  } catch {
    throw new Error(`Could not read that ${kind === 'pdf' ? 'PDF' : kind === 'docx' ? 'Word file' : 'file'}. Paste the text instead.`);
  }
  const out = tidyCvText(text);
  if (out.length < 80) throw new Error(kind === 'pdf' ? 'Hardly any text came out of that PDF (it may be a scanned image). Paste the text instead.' : 'That file has hardly any text in it.');
  return out;
}
