// Dev server config for the pixel playground only (the app's own vite.config.ts is untouched).
// Run from web/: npx vite --config playground/vite.config.ts --port 5191 --strictPort
// It ignores build output folders other agents write inside web/, which crash the file watcher on Windows.
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [react()],
  server: { watch: { ignored: ['**/dist*/**', '**/node_modules/**', '**/voice-lab/**', '**/.git/**'] } },
  optimizeDeps: { entries: ['playground/index.html'] },
});
