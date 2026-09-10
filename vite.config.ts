import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // El servidor de datos corre aparte, en 3001.
    proxy: { '/api': 'http://localhost:3001' },
  },
  build: { outDir: 'dist' },
});
