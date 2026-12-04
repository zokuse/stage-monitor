import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function injectProdCspPlugin(): Plugin {
  return {
    name: 'inject-prod-csp',
    transformIndexHtml(html) {
      return {
        html,
        tags: [
          {
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content:
                "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' blob:; worker-src blob:; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob:",
            },
            injectTo: 'head-prepend',
          },
        ],
      };
    },
  };
}

export default defineConfig(({ command }) => ({
  plugins: command === 'build' ? [react(), injectProdCspPlugin()] : [react()],
  base: './',
  root: '.',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
}));
