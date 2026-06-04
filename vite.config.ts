import legacy from '@vitejs/plugin-legacy';
import { defineConfig } from 'vite';

export default defineConfig({
  base: normalizeBase(process.env.VITE_PUBLIC_BASE_PATH ?? '/'),
  plugins: [
    legacy({
      modernPolyfills: true,
      renderLegacyChunks: false,
    }),
  ],
  build: {
    target: 'es2020',
    sourcemap: true,
  },
});

function normalizeBase(value: string): string {
  if (value === '/') {
    return value;
  }

  const trimmed = value.replace(/^\/+|\/+$/g, '');
  return `/${trimmed}/`;
}
