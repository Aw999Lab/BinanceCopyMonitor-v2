import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const isInsideWorktree = /[\\/]\.worktrees[\\/]/.test(import.meta.url);

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
            return 'react-vendor';
          }
          if (/[\\/]node_modules[\\/]@tauri-apps[\\/]/.test(id)) {
            return 'tauri-vendor';
          }
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
    css: true,
    testTimeout: 15000,
    exclude: ['**/node_modules/**', '**/dist/**', ...(isInsideWorktree ? [] : ['**/.worktrees/**'])],
  },
});
