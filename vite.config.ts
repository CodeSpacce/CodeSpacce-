import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('node_modules/@monaco-editor/') ||
            id.includes('node_modules/monaco-editor/esm/vs/editor/') ||
            id.includes('node_modules/monaco-editor/esm/vs/base/') ||
            id.includes('node_modules/monaco-editor/esm/vs/platform/') ||
            id.includes('node_modules/monaco-editor/esm/vs/nls/') ||
            id.includes('node_modules/monaco-editor/esm/vs/features/') ||
            id.includes('node_modules/monaco-editor/esm/vs/languages/features/common/')
          ) {
            return 'monaco-core';
          }
          if (id.includes('node_modules/lucide-react/')) {
            return 'icons-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
