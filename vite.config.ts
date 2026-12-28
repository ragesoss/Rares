import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Keep the browser's own Host header, so the server sees requests as coming from its own site.
const api = { target: `http://localhost:${process.env.API_PORT ?? 8787}`, changeOrigin: false };

export default defineConfig({
  root: 'src/web',
  publicDir: '../../public',
  plugins: [react()],
  build: { outDir: '../../dist', emptyOutDir: true, target: 'es2022' },
  server: {
    port: 5173,
    proxy: { '^/(api|auth|data|five)/': api, '/daily.xml': api },
  },
});
