import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { voiceAssets } from './scripts/vite-voice-plugin.mjs';

export default defineConfig({
  plugins: [react(), voiceAssets()],
  server: { port: Number(process.env.HD_WEB_PORT ?? 5173), proxy: { '/api': process.env.HD_API ?? 'http://localhost:8787' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  // voice workers import ES modules (transformers.js, kokoro-js), so they must be built as ES, not IIFE
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@ricky0123/vad-web', 'onnxruntime-web', '@huggingface/transformers', 'kokoro-js'] },
  test: { environment: 'jsdom' },
});
