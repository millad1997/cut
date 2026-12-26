import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const repo = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  // Relative addresses, because the same build runs under CUT and in a folder on somebody's web server.
  base: './',
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^@cut\/(core|livekit)\/(.+)$/, replacement: `${repo}packages/$1/src/$2` },
      { find: '@fonts', replacement: `${repo}node_modules/@expo-google-fonts` },
    ],
    dedupe: ['react', 'react-dom', 'zod'],
  },
  // For work on the player: CUT_LIVE_FOLDER=/path/to/a/live/folder npm run dev -w @cut/live
  publicDir: process.env.CUT_LIVE_FOLDER ?? false,
  server: { host: '127.0.0.1', port: 5174, strictPort: false, fs: { allow: [repo] } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2023', sourcemap: true, copyPublicDir: false },
});
