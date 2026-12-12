import { defineConfig } from 'vite';

export default defineConfig({
  build: { chunkSizeWarningLimit: 2000 }, // three.js is one big chunk; that's fine for a game
});
