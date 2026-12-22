import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { standardDecoratorPlugin } from './vitest.shared.ts'

const packageRoot = fileURLToPath(new URL('.', import.meta.url))
const uiPrimitivesStub = fileURLToPath(new URL('./tests/ui-primitives.stub.tsx', import.meta.url))

export default defineConfig({
  root: import.meta.dirname,
  plugins: [standardDecoratorPlugin()],
  resolve: {
    alias: [
      { find: /^@deepseek-ai\/dsh-client-ui-primitives$/, replacement: uiPrimitivesStub },
      { find: /^@deepseek-ai\/dsh-client-ui-primitives\/client$/, replacement: uiPrimitivesStub },
    ],
  },
  server: { fs: { allow: [packageRoot] } },
  test: {
    include: ['tests/**/*.spec.ts'],
    maxWorkers: 1,
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
})
