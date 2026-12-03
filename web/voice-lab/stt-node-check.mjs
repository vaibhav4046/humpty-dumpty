// Node (not browser) sanity check for the whisper model used by the voice stack.
// Usage (from D:\humpty-dumpty\web):  node voice-lab/stt-node-check.mjs <model> <wav16k.wav> [reference text]
import { readFileSync } from 'node:fs';
import { pipeline, env } from '@huggingface/transformers';

const [model = 'Xenova/whisper-tiny.en', wavPath, reference = ''] = process.argv.slice(2);
if (!wavPath) throw new Error('usage: stt-node-check.mjs <model> <wav> [reference]');

function readWav16kMono(path) {
  const b = readFileSync(path);
  let o = 12;
  let fmt = null;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4);
    const size = b.readUInt32LE(o + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(o + 10), rate: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) };
    if (id === 'data') {
      if (!fmt || fmt.bits !== 16 || fmt.ch !== 1 || fmt.rate !== 16000) throw new Error('need 16k mono 16-bit wav: ' + JSON.stringify(fmt));
      const n = size / 2;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(o + 8 + i * 2) / 32768;
      return out;
    }
    o += 8 + size + (size % 2);
  }
  throw new Error('no data chunk');
}

const norm = (s) => s.toLowerCase().replace(/-/g, '').replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
function wer(ref, hyp) {
  const r = norm(ref), h = norm(hyp);
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 0; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++)
    for (let j = 1; j <= h.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return { wer: d[r.length][h.length] / r.length, refWords: r.length, edits: d[r.length][h.length] };
}

env.allowLocalModels = false;
const audio = readWav16kMono(wavPath);
console.log(`audio: ${(audio.length / 16000).toFixed(2)}s`);
const t0 = Date.now();
const seen = new Map();
const asr = await pipeline('automatic-speech-recognition', model, {
  dtype: 'q8',
  device: 'cpu',
  progress_callback: (p) => {
    if (p.status === 'progress' && Math.floor(p.progress / 50) !== seen.get(p.file)) {
      seen.set(p.file, Math.floor(p.progress / 50));
      console.log(`  download ${p.file} ${Math.round(p.progress)}%`);
    }
  },
});
console.log(`model loaded in ${Date.now() - t0} ms`);
const t1 = Date.now();
const out = await asr(audio);
const text = (Array.isArray(out) ? out[0] : out).text.trim();
console.log(`transcribed in ${Date.now() - t1} ms`);
console.log('TRANSCRIPT:', JSON.stringify(text));
if (reference) {
  const r = wer(reference, text);
  console.log(`REFERENCE : ${JSON.stringify(reference)}`);
  console.log(`WER: ${(r.wer * 100).toFixed(1)}% (${r.edits} edits / ${r.refWords} ref words)`);
}
