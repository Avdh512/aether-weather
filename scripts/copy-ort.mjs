// Copies ONNX Runtime's WASM loader into public/ort for the dev server.
// (Production builds bundle a fingerprinted copy from the worker chunk and
// strip dist/ort — see vite.config.js.)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
const dstDir = path.join(root, 'public', 'ort');
const files = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];

fs.mkdirSync(dstDir, { recursive: true });
for (const f of files) {
  const src = path.join(srcDir, f);
  const dst = path.join(dstDir, f);
  if (!fs.existsSync(src)) {
    console.warn('[copy-ort] missing', src, '- run npm install first');
    process.exit(0);
  }
  fs.copyFileSync(src, dst);
}
console.log('[copy-ort] ONNX Runtime WASM loader ready in public/ort');
