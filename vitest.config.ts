import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
// .tsx tests opt into jsdom with a per-file `// @vitest-environment jsdom` pragma; the rest run in node.
export default defineConfig({ plugins: [react()], test: { include: ['tests/unit/**/*.test.{ts,tsx}'] } })
