import { defineConfig } from 'vite';

export default defineConfig({
  resolve: { alias: [{ find: /^onnxruntime-web$/, replacement: 'onnxruntime-web/wasm' }] },
  worker: { format: 'es' },
  oxc: { jsx: { runtime: 'automatic' } }
});
