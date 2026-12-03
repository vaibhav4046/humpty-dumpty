// Copies the runtime assets of the in-browser voice stack from node_modules into web/public/vad,
// so nothing is fetched from a CDN at runtime (only model weights come from huggingface.co).
//
//   public/vad/              Silero VAD worklet + v5 model, onnxruntime-web wasm for the VAD (@ricky0123/vad-web)
//   public/vad/ort-hf/       onnxruntime-web wasm matching @huggingface/transformers (Whisper STT)
//   public/vad/ort-kokoro/   onnxruntime-web wasm matching the transformers copy bundled inside kokoro-js (TTS)
//
// Run: node scripts/copy-voice-assets.mjs   (idempotent; skips files whose size already matches)
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = join(webDir, 'public', 'vad');

/** Node-style lookup of an installed package directory, starting at `from` and walking up. */
function findPackage(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dirname(dir) === dir) throw new Error(`Cannot find package ${name} from ${from}`);
  }
}

const vadWeb = findPackage('@ricky0123/vad-web', webDir);
const transformers = findPackage('@huggingface/transformers', webDir);
const kokoro = findPackage('kokoro-js', webDir);

const plan = [
  { from: join(vadWeb, 'dist'), to: '', files: ['vad.worklet.bundle.min.js', 'silero_vad_v5.onnx'] },
  {
    from: join(findPackage('onnxruntime-web', vadWeb), 'dist'),
    to: '',
    files: ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'],
  },
  {
    from: join(findPackage('onnxruntime-web', transformers), 'dist'),
    to: 'ort-hf',
    files: ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'],
  },
  {
    from: join(findPackage('onnxruntime-web', kokoro), 'dist'),
    to: 'ort-kokoro',
    files: [
      'ort-wasm-simd-threaded.mjs',
      'ort-wasm-simd-threaded.wasm',
      'ort-wasm-simd-threaded.jsep.mjs',
      'ort-wasm-simd-threaded.jsep.wasm',
    ],
  },
];

let copied = 0;
let skipped = 0;
for (const { from, to, files } of plan) {
  for (const f of files) {
    const src = join(from, f);
    const dest = join(outRoot, to, f);
    if (!existsSync(src)) throw new Error(`Missing source asset: ${src}`);
    if (existsSync(dest) && statSync(dest).size === statSync(src).size) {
      skipped++;
      continue;
    }
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    copied++;
    console.log(`copied ${to ? `${to}/` : ''}${f} (${(statSync(dest).size / 1048576).toFixed(1)} MB)`);
  }
}
console.log(`voice assets ready in ${outRoot}: ${copied} copied, ${skipped} up to date`);
