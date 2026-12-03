// Dev harness config (port 5192). Run from web/:  npx vite -c voice-lab/vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { voiceAssets } from '../scripts/vite-voice-plugin.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: here,
  publicDir: fileURLToPath(new URL('../public', import.meta.url)),
  plugins: [react(), voiceAssets()],
  server: { port: 5192, strictPort: true, fs: { allow: [fileURLToPath(new URL('../..', import.meta.url))] } },
  preview: { port: 5192, strictPort: true },
  // transformers.js / kokoro-js use dynamic imports inside workers, which needs ES-format worker bundles.
  worker: { format: 'es' },
  // vad-web ships CommonJS, so it must be pre-bundled; the ONNX/HF packages must stay untouched.
  optimizeDeps: { include: ['@ricky0123/vad-web'], exclude: ['@huggingface/transformers', 'kokoro-js'] },
  build: { outDir: fileURLToPath(new URL('./dist', import.meta.url)), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 6000 },
});
