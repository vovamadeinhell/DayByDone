import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'
const fixture = (file) => fileURLToPath(new URL('./tests/' + file, import.meta.url))
export default defineConfig({
  resolve: {
    alias: [
      { find: /^sdk\/db$/, replacement: fixture('sdk-db.js') },
      { find: /^sdk$/, replacement: fixture('sdk.js') },
    ],
  },
})
