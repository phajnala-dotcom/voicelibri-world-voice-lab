import legacy from '@vitejs/plugin-legacy';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/voicelibri-world-voice-lab/',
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
