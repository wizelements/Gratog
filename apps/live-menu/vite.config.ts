import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react(), cloudflare({ inspectorPort: false })],
  resolve: {
    alias: { '@': fileURLToPath(new URL('../../', import.meta.url)) },
    dedupe: ['react', 'react-dom'],
  },
  server: { port: 5173, strictPort: true, allowedHosts: ['terminal.local'] },
});
