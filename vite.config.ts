import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwind(),
    {
      name: 'telegram-web-app',
      transformIndexHtml() {
        if (mode === 'telegram' || mode === 'bot')
          return [
            {
              tag: 'script',
              attrs: { src: 'https://telegram.org/js/telegram-web-app.js?65' },
              injectTo: 'head-prepend' as const,
            },
          ]
      },
    },
  ],
  base: './',
  optimizeDeps: { entries: ['index.html'] },
  server: {
    port: 5173,
    strictPort: true,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem,key}', '*.sqlite*', '**/.git/**', '**/.tgcloud/**'] },
  },
  build: {
    license: mode === 'production' ? { fileName: 'THIRD-PARTY.md' } : false,
    outDir: mode === 'bot' ? 'dist-bot' : mode === 'telegram' ? 'dist-telegram' : 'dist',
    rollupOptions: { output: { manualChunks: { validation: ['zod'] } } },
  },
}))
