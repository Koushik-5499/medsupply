import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const VENDOR_CHUNKS: readonly (readonly [string, readonly string[]])[] = [
  ['vendor-map', ['leaflet']],
  ['vendor-charts', ['recharts', 'd3-', 'victory-vendor']],
  ['vendor-react', ['react-router', 'react-dom', '/react/']],
];

function resolveVendorChunk(id: string): string | null {
  if (!id.includes('node_modules')) {
    return null;
  }
  const match = VENDOR_CHUNKS.find(([, markers]) =>
    markers.some((marker) => id.includes(marker))
  );
  return match ? match[0] : null;
}

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              debugName: 'vendor-chunks',
              name: resolveVendorChunk,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_BASE_URL ?? 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'jsdom',
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**'],
    setupFiles: ['./src/test/setup.ts'],
    css: true,
    globals: true,
    testTimeout: 15000,
    env: {
      VITE_USE_MOCK: 'true',
      VITE_API_BASE_URL: 'http://localhost:8000',
      VITE_USER_ROLE: 'pharmacist',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/main.tsx', 'src/test/**', 'src/api/fixtures/**', 'src/types/**'],
    },
  },
});
