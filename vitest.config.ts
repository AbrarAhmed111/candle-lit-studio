import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  // The app leaves JSX to Next.js, so tests compile it themselves
  esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['tests/**/*.test.ts'],
    // Each database test file boots its own in-memory Postgres
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
})
