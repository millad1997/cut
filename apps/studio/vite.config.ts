import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const server = process.env.CUT_SERVER ?? 'http://127.0.0.1:4747';

/** Browser-side packages are consumed as source, so a change in core or the renderer shows up without a build. */
const packages = ['core', 'renderer', 'audio'].flatMap((name) => [
  { find: new RegExp(`^@cut/${name}$`), replacement: `${repo}packages/${name}/src/index.ts` },
  { find: new RegExp(`^@cut/${name}/(.+)$`), replacement: `${repo}packages/${name}/src/$1` },
]);

// The server only answers same-origin requests, so the dev proxy presents itself as the server's own origin.
const proxy = { target: server, changeOrigin: true, headers: { origin: server } };

export default defineConfig(({ command }) => ({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // Relative URLs let the server mount the build anywhere.
  base: './',
  plugins: [react()],
  resolve: { alias: [...packages, { find: '@fonts', replacement: `${repo}node_modules/@expo-google-fonts` }], dedupe: ['react', 'react-dom', 'zustand', 'immer', 'zod'] },
  define: { __MOCK_MEDIA__: JSON.stringify(command === 'serve' && existsSync(`${repo}.cut-test/shell/media`) ? `/@fs${repo}.cut-test/shell/media/` : '') },
  server: { host: '127.0.0.1', port: 5173, strictPort: false, fs: { allow: [repo] }, proxy: { '/api': proxy, '/fonts': proxy } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2023', sourcemap: true, chunkSizeWarningLimit: 1500 },
}));
