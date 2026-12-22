import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const require = createRequire(import.meta.url);
const monacoEditorApiPath = require.resolve('monaco-editor/editor/editor.api');
const monacoVsRoot = path.resolve(path.dirname(monacoEditorApiPath), '..');
const repoRoot = path.resolve(monacoVsRoot, '../../../..');

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    fs: {
      allow: [repoRoot],
    },
  },
  optimizeDeps: {
    exclude: ['monaco-editor'],
  },
  resolve: {
    alias: {
      '@monaco-codicon': path.join(monacoVsRoot, 'base/browser/ui/codicons/codicon'),
    },
  },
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
