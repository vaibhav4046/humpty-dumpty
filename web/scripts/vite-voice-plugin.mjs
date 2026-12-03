// Vite plugin for the voice stack's runtime assets (served from public/vad).
//
// In `vite dev`, onnxruntime-web loads its wasm glue with a dynamic import() of /vad/*.mjs. Vite appends
// "?import" to that and then refuses to serve files that live in /public. This middleware serves them as
// plain JavaScript before Vite's own handling. Production builds are unaffected (static files).
//
// Usage in vite.config.ts:  import { voiceAssets } from './scripts/vite-voice-plugin.mjs';  plugins: [voiceAssets()]
import { createReadStream, existsSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function voiceAssets() {
  return {
    name: 'hd-voice-assets',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (!/^\/vad\/.*\.mjs$/.test(path)) return next();
        const file = normalize(join(publicDir, path));
        if (!file.startsWith(publicDir) || !existsSync(file)) return next();
        res.setHeader('Content-Type', 'text/javascript');
        res.setHeader('Cache-Control', 'no-cache');
        createReadStream(file).pipe(res);
      });
    },
  };
}
