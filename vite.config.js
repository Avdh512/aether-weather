import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

// public/ort holds a dev-only copy of the ONNX Runtime WASM loader (Vite can't
// resolve ORT's own wasm URL from pre-bundled deps in dev). Production builds
// bundle a fingerprinted copy from the worker chunk, so drop the duplicate.
const stripDevOrt = {
  name: 'aether-strip-dev-ort',
  apply: 'build',
  closeBundle() {
    const dir = path.resolve(__dirname, 'dist', 'ort');
    fs.rmSync(dir, { recursive: true, force: true });
  },
};

// Relative base so the same static build works on GitHub Pages (/aether-weather/)
// and on Surge (root domain).
export default defineConfig({
  base: './',
  plugins: [stripDevOrt],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 2500,
  },
  server: { host: '127.0.0.1', port: 5173, strictPort: false },
  preview: { host: '127.0.0.1', port: 4173 },
});
