import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

// The native integration suite only runs when given its dedicated local database.
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // `server-only` throws the moment it is imported outside a Server
      // Component, which would make most of the code worth testing untestable —
      // leaving only the option of re-implementing it in the test file, and
      // that is how a test comes to pass while the real code is broken. This is
      // the same empty module the server build resolves it to.
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
