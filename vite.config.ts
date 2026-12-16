import { defineConfig } from 'vite';
// base relativa: o build funciona na raiz ou em subdiretório (GitHub Pages)
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 4000, assetsInlineLimit: 0 },
  server: { port: 5173 },
});
