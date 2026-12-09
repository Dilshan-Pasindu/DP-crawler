import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    cli: 'src/cli.ts',
    index: 'src/index.ts',
    'dashboard-server': 'src/dashboard/server/index.ts',
    'local-worker': 'src/dashboard/worker/local-worker.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  dts: true,
  clean: true,
  sourcemap: true,
});
