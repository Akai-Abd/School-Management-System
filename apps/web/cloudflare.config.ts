import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'akai-school',
    compatibilityDate: '2026-12-05',
    entrypoint: './src/worker.ts',
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*', '/public', '/public/*', '/healthz', '/readyz'],
    },
    env: {
      API_ORIGIN: bindings.text('https://school-management-system-cram.onrender.com'),
      ASSETS: bindings.assets(),
    },
  },
});
