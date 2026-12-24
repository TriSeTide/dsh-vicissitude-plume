import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as VicissitudePlume from '../src/index.ts'
import { WIKI_TOOL_NAME_ZH, WIKI_TOOL_NAMES } from '../src/types.ts'
import { VicissitudePlumeService } from '../src/service.ts'
import { createHarness, MemoryCredentials } from './helpers.ts'

describe('plugin mount and disposal with the real DSH tool registry', () => {
  it('exposes the five tools in the real ToolsService and removes every registration on unload', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'vp-mount-'))
    try {
      for (let round = 0; round < 2; round += 1) {
        const ctx = new Context()
        try {
          await mountAgentLoopTestDependencies(ctx)
          ;(ctx as unknown as { provide(key: string, value: unknown): void }).provide('credentials', new MemoryCredentials())
          const fiber = await ctx.plugin(VicissitudePlume, { stateDir })
          expect(VicissitudePlume.name).toBe('vicissitude-plume')
          expect([...WIKI_TOOL_NAMES].every(name => ctx.tools.get(name)?.name === name)).toBe(true)
          expect(ctx.tools.getAll().filter(definition => (WIKI_TOOL_NAMES as readonly string[]).includes(definition.name))).toHaveLength(5)
          for (const name of WIKI_TOOL_NAMES) {
            expect(WIKI_TOOL_NAME_ZH[name].length).toBeGreaterThan(0)
            expect(ctx.tools.get(name)?.description.length).toBeGreaterThan(20)
            expect(ctx.tools.get(name)?.description).toContain('default branch')
            const parameters = ctx.tools.get(name)?.parameters as Record<string, unknown> | undefined
            const properties = (parameters?.['properties'] ?? parameters ?? {}) as Record<string, unknown>
            expect(properties['branch']).toBeDefined()
          }
          const commitParameters = ctx.tools.get('wiki_commit')?.parameters as Record<string, unknown> | undefined
          const commitProperties = (commitParameters?.['properties'] ?? commitParameters ?? {}) as Record<string, unknown>
          expect(commitProperties['createBranch']).toBeDefined()
          expect(ctx.tools.get('wiki_commit')?.description).toContain('createBranch')
          expect((commitProperties['operations'] as { description?: string } | undefined)?.description).toContain('200')
          expect((commitProperties['operations'] as { description?: string } | undefined)?.description).toContain('createSource')
          await fiber.dispose()
          expect([...WIKI_TOOL_NAMES].some(name => ctx.tools.get(name) !== undefined)).toBe(false)
        } finally {
          await ctx.fiber.dispose()
        }
      }
    } finally {
      await rm(stateDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }, 60_000)

  it('exposes no plugin-level Git commit identity in snapshots or RPC', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const service = new VicissitudePlumeService(h.ctx, { stateDir: h.stateDir })
    await service.store.ready
    const snapshot = await service.state()
    expect('identity' in snapshot).toBe(false)
    expect('setIdentity' in service).toBe(false)
    expect('getIdentity' in service.manager).toBe(false)
  })
})
