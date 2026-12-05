import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';

export default defineConfig(({ command }) => ({
  plugins: command === 'build' ? [react(), cloudflare()] : [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
      '/public': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
}));
