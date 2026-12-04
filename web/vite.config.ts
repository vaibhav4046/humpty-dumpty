import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: Number(process.env.HD_WEB_PORT ?? 5173), proxy: { '/api': process.env.HD_API ?? 'http://localhost:8787' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  optimizeDeps: { exclude: ['@ricky0123/vad-web', 'onnxruntime-web', '@huggingface/transformers', 'kokoro-js'] },
  test: { environment: 'jsdom' },
});
