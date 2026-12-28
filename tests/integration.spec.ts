import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as VicissitudePlume from '../src/index.ts'
import type { VicissitudePlumeService } from '../src/service.ts'
import { WIKI_TOOL_NAMES, WIKI_TOOL_NAME_ZH } from '../src/types.ts'
import { MemoryCredentials } from './helpers.ts'

type AnyResult = { isError: boolean; value?: unknown; error?: { info?: { code?: string }; message?: string } }

async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out')
    await new Promise<void>(resolve => { setTimeout(resolve, 10) })
  }
}

describe('real DSH ToolsService + Agent integration', () => {
  it('registers real global tools, filters pre-existing sessions, inherits only for new sessions, and executes all five tools', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vp-integration-'))
    const project = join(root, 'project')
    await mkdir(project, { recursive: true })
    const ctx = new Context()
    try {
      await mountAgentLoopTestDependencies(ctx, { workingDirectory: true, systemPrompt: { personaPrefix: '', personaSuffix: '' } })
      ;(ctx as unknown as { provide(key: string, value: unknown): void }).provide('credentials', new MemoryCredentials())
      const harness = await mountAgentLoopTestHarness(ctx)
      // Sessions that already existed before this plugin was installed: they must not inherit later choices.
      const a1 = await harness.create(SessionId('it-a1'), { provider: 'mock', model: 'mock' }, { cwd: project })
      const a2 = await harness.create(SessionId('it-a2'), { provider: 'mock', model: 'mock' }, { cwd: project })
      const fiber = await ctx.plugin(VicissitudePlume, { stateDir: join(root, 'state') })
      try {
        const service = ctx.get('vicissitudePlume') as VicissitudePlumeService
        const names = (agent: typeof a1): string[] => ToolStep.capture(ctx.tools, agent).declarations.map(definition => definition.name)
        expect(names(a1)).not.toContain('wiki_search')
        expect(names(a2)).not.toContain('wiki_search')
        expect(ctx.tools.get('wiki_commit')?.name).toBe('wiki_commit')

        const snapshot = await service.addRepo({ name: 'Integration Wiki', location: join(root, 'wiki') })
        const repoId = snapshot.repos[0]!.repoId
        await service.setSessionRepo({ sessionId: 'it-a1', repoId })
        expect(names(a1)).toEqual(expect.arrayContaining([...WIKI_TOOL_NAMES]))
        // AC-03 regression: a pre-existing session without a binding stays null after a1's selection.
        expect(names(a2)).not.toContain('wiki_search')
        expect((await service.getSessionRepo('it-a2')).repoId).toBeNull()

        // A new session created after the selection inherits the workspace default and gets the tools.
        const a3 = await harness.create(SessionId('it-a3'), { provider: 'mock', model: 'mock' }, { cwd: project })
        await waitFor(() => names(a3).includes('wiki_search'))
        expect(names(a3)).toEqual(expect.arrayContaining([...WIKI_TOOL_NAMES]))
        expect((await service.getSessionRepo('it-a3')).repoId).toBe(repoId)

        // Another tool-management mask intersects with ours after our own restriction is released.
        const a4 = await harness.create(SessionId('it-a4'), { provider: 'mock', model: 'mock' }, { cwd: project })
        await waitFor(() => names(a4).includes('wiki_search'))
        const releaseExternal = a4.ctx.tools.restrict({ deny: ['wiki_search'] })
        expect(names(a4)).not.toContain('wiki_search')
        expect(names(a4)).toContain('wiki_read')
        releaseExternal()
        expect(names(a4)).toContain('wiki_search')

        // A subagent inherits the parent's Wiki tools with no own picker; nested subagents follow too.
        const child = await harness.create(SessionId('it-a1-sub'), { provider: 'mock', model: 'mock' }, {
          cwd: project, origin: 'subagent', parentSession: a1.session.id,
        } as never)
        await waitFor(() => names(child).includes('wiki_search'))
        expect(names(child)).toEqual(expect.arrayContaining([...WIKI_TOOL_NAMES]))
        expect((await service.getSessionRepo('it-a1-sub')).repoId).toBe(repoId)
        const grandchild = await harness.create(SessionId('it-a1-sub-sub'), { provider: 'mock', model: 'mock' }, {
          cwd: project, origin: 'subagent', parentSession: child.session.id,
        } as never)
        await waitFor(() => names(grandchild).includes('wiki_search'))
        expect(names(grandchild)).toEqual(expect.arrayContaining([...WIKI_TOOL_NAMES]))

        // An external tool-management mask on the child still intersects and releases cleanly.
        const releaseChildExternal = child.ctx.tools.restrict({ deny: ['wiki_search'] })
        expect(names(child)).not.toContain('wiki_search')
        expect(names(child)).toContain('wiki_read')
        releaseChildExternal()
        expect(names(child)).toContain('wiki_search')

        // Turning the parent off closes the whole tree; turning it on reopens it.
        await service.setSessionRepo({ sessionId: 'it-a1', repoId: null })
        expect(names(child)).not.toContain('wiki_search')
        expect(names(grandchild)).not.toContain('wiki_search')
        await service.setSessionRepo({ sessionId: 'it-a1', repoId })
        expect(names(child)).toEqual(expect.arrayContaining([...WIKI_TOOL_NAMES]))
        expect(names(grandchild)).toEqual(expect.arrayContaining([...WIKI_TOOL_NAMES]))

        // Execute all five tools through the real DSH tool pipeline.
        const signal = new AbortController().signal
        const step = ToolStep.capture(ctx.tools, a1)
        let sequence = 0
        const runTool = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
          sequence += 1
          const batch = await ctx.tools.execute({
            agent: a1, signal, toolStep: step,
            calls: [{ type: 'tool-call', id: ToolCallId(`it-call-${String(sequence)}`), name, arguments: JSON.stringify(args) }],
          })
          const outcome = batch.results[0]?.result as AnyResult | undefined
          if (outcome === undefined) throw new Error(`no outcome for ${name}`)
          if (outcome.isError) throw new Error(`${name} failed: ${outcome.error?.info?.code ?? ''} ${outcome.error?.message ?? ''}`)
          return outcome.value
        }
        const committed = await runTool('wiki_commit', {
          idempotencyKey: 'integration-commit',
          note: 'integration seed note',
          operations: [{ op: 'create', tempKey: 'seed', title: 'Integration Seed', kind: 'topic', path: 'wiki/seed.md', body: 'Integration 记忆之羽 body.\n' }],
        }) as { pages: { pageId: string }[]; changeSetId: string; replayed: boolean }
        expect(committed.replayed).toBe(false)
        expect(committed.pages).toHaveLength(1)
        const pageId = committed.pages[0]!.pageId
        const searched = await runTool('wiki_search', { query: '记忆之羽' }) as { items: { pageId: string }[] }
        expect(searched.items.map(item => item.pageId)).toContain(pageId)
        const read = await runTool('wiki_read', { ref: pageId }) as { kind: string; body: string }
        expect(read.kind).toBe('page')
        expect(read.body).toContain('Integration 记忆之羽 body.')
        const history = await runTool('wiki_history', { pageId }) as { versions: unknown[] }
        expect(history.versions.length).toBeGreaterThan(0)
        expect((history.versions[0] as { note?: string | null }).note).toBe('integration seed note')
        const lint = await runTool('wiki_lint', {}) as { pageCount: number }
        expect(lint.pageCount).toBeGreaterThanOrEqual(2)
        const failedBatch = await ctx.tools.execute({
          agent: a1, signal, toolStep: step,
          calls: [{ type: 'tool-call', id: ToolCallId('it-call-error'), name: 'wiki_lint', arguments: JSON.stringify({ branch: 'no-such-branch' }) }],
        })
        const failed = failedBatch.results[0]?.result as AnyResult | undefined
        expect(failed?.isError).toBe(true)
        expect(failed?.error?.info?.code).toBe('WIKI_BRANCH_NOT_FOUND')
        expect(failed?.error?.message).toContain('[WIKI_BRANCH_NOT_FOUND]')
        expect(failed?.error?.message).toContain('availableBranches')

        // Every tool can target another local branch; createBranch is explicit.
        const featureCommit = await runTool('wiki_commit', {
          idempotencyKey: 'integration-branch-commit', branch: 'feature', createBranch: true,
          operations: [{ op: 'create', tempKey: 'seed', title: 'Feature Seed', path: 'wiki/feature-seed.md', body: 'Feature branch 记忆之羽 marker.\n' }],
        }) as { branch: string; createdBranch: boolean; parentChangeSetId: string | null; pages: { pageId: string }[] }
        expect(featureCommit.branch).toBe('feature')
        expect(featureCommit.createdBranch).toBe(true)
        expect(featureCommit.parentChangeSetId).toBe(committed.changeSetId)
        const featurePageId = featureCommit.pages[0]!.pageId
        const featureSearch = await runTool('wiki_search', { query: 'Feature branch', branch: 'feature' }) as { branch: string; items: { pageId: string }[] }
        expect(featureSearch.branch).toBe('feature')
        expect(featureSearch.items.map(item => item.pageId)).toContain(featurePageId)
        const featureRead = await runTool('wiki_read', { ref: featurePageId, branch: 'feature' }) as { branch: string; body: string }
        expect(featureRead.branch).toBe('feature')
        expect(featureRead.body).toContain('Feature branch 记忆之羽 marker.')
        const featureHistory = await runTool('wiki_history', { pageId: featurePageId, branch: 'feature' }) as { branch: string; versions: unknown[] }
        expect(featureHistory.branch).toBe('feature')
        expect(featureHistory.versions.length).toBeGreaterThan(0)
        const featureLint = await runTool('wiki_lint', { branch: 'feature' }) as { branch: string; availableBranches: string[] }
        expect(featureLint.branch).toBe('feature')
        expect(featureLint.availableBranches).toEqual(['feature', 'main'])
        const defaultSearch = await runTool('wiki_search', { query: 'Feature branch' }) as { branch: string; items: { pageId: string }[] }
        expect(defaultSearch.branch).toBe('main')
        expect(defaultSearch.items.map(item => item.pageId)).not.toContain(featurePageId)

        // Switching to no repository hides the tools again for the next step.
        await service.setSessionRepo({ sessionId: 'it-a1', repoId: null })
        expect(names(a1)).not.toContain('wiki_search')
        expect(names(child)).not.toContain('wiki_search')
        expect(names(grandchild)).not.toContain('wiki_search')
      } finally {
        await fiber.dispose()
      }
    } finally {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  }, 120_000)

  it('registers Chinese names through optional relentlessSword and disposes them without requiring that plugin', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vp-names-'))
    const ctx = new Context()
    try {
      await mountAgentLoopTestDependencies(ctx)
      ;(ctx as unknown as { provide(key: string, value: unknown): void }).provide('credentials', new MemoryCredentials())
      const names = new Map<string, string>()
      let disposed = 0
      ;(ctx as unknown as { provide(key: string, value: unknown): void }).provide('relentlessSword', {
        registerToolName(toolId: string, nameZh: string): () => void {
          names.set(toolId, nameZh)
          return () => { names.delete(toolId); disposed += 1 }
        },
      })
      const fiber = await ctx.plugin(VicissitudePlume, { stateDir: join(root, 'state') })
      expect(Object.fromEntries(names)).toEqual(WIKI_TOOL_NAME_ZH)
      await fiber.dispose()
      expect(names.size).toBe(0)
      expect(disposed).toBe(5)
    } finally {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
