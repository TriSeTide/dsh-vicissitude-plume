import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createHarness } from './helpers.ts'
import { VicissitudePlumeService } from '../src/service.ts'
import { StateStore } from '../src/state.ts'
import { SessionBindings } from '../src/session/bindings.ts'
import { SessionLocator } from '../src/session/locator.ts'
import { WIKI_TOOL_NAMES } from '../src/types.ts'

interface FakeWorkspace { id: string; defaultEnvironmentId: string; path: string; sessionIds: string[] }

function provideWorkspace(ctx: Context, workspaces: FakeWorkspace[], sessions: Record<string, string>, createdAt: Record<string, number> = {}): void {
  const provide = (ctx as unknown as { provide(key: string, value: unknown): void }).provide.bind(ctx)
  provide('workspaceRegistry', {
    list: () => workspaces,
    environents: {
      mainDirectory: (id: string) => {
        const found = workspaces.find(workspace => workspace.defaultEnvironmentId === id)
        if (found === undefined) throw new Error(`workspace environment not found: ${id}`)
        return found.path
      },
    },
  })
  provide('sessions', { get: (id: string) => sessions[id] === undefined ? undefined : { id, header: { cwd: sessions[id], createdAt: createdAt[id] } } })
}

describe('session repository selection and workspace inheritance (AC-03)', () => {
  it('inherits only for new sessions, persists null choices, and leaves pre-existing sessions untouched', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const repo = await h.manager.addRepository({ name: 'Wiki', location: join(h.root, 'wiki-repo') })
    const future = Date.now() + 60_000
    const projectA = join(h.root, 'project-a')
    const projectB = join(h.root, 'project-b')
    const workspaces: FakeWorkspace[] = [
      { id: 'ws-1', defaultEnvironmentId: 'env-1', path: projectA, sessionIds: ['old1', 'old2', 'n1', 'n2', 'n4', 'n5'] },
      { id: 'ws-2', defaultEnvironmentId: 'env-2', path: projectB, sessionIds: ['n3'] },
    ]
    const sessions: Record<string, string> = { old1: projectA, old2: projectA, n1: projectA, n2: projectA, n3: projectB, n4: projectA, n5: projectA }
    const createdAt: Record<string, number> = { old1: 1, old2: 1, n1: future, n2: future, n3: future, n4: future, n5: future }
    provideWorkspace(h.ctx, workspaces, sessions, createdAt)
    expect(await h.bindings.ensure('n1')).toBeNull()
    const set = await h.bindings.setSessionRepo('n1', repo.repoId)
    expect(set.workspaceKey).toBe('workspace:ws-1')
    // Pre-existing sessions created before this plugin instance loaded never inherit later choices.
    expect(await h.bindings.ensure('old1')).toBeNull()
    expect(await h.bindings.repoFor('old2')).toBeNull()
    expect(await h.bindings.ensure('n2')).toBe(repo.repoId)
    expect(await h.bindings.ensure('n3')).toBeNull()
    await h.bindings.setSessionRepo('n2', null)
    expect((await h.store.read()).defaults['workspace:ws-1']?.repoId).toBeNull()
    expect(await h.bindings.repoFor('n1')).toBe(repo.repoId)
    expect(await h.bindings.ensure('n4')).toBeNull()
    await h.bindings.setSessionRepo('n1', null)
    expect(await h.bindings.repoFor('n1')).toBeNull()
    expect(await h.bindings.ensure('n5')).toBeNull()
    expect(await h.bindings.repoFor('old1')).toBeNull()
  })
  it('falls back to a normalized canonical path only when no workspace identity is recognized', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const repo = await h.manager.addRepository({ name: 'Wiki', location: join(h.root, 'wiki-repo') })
    const cwd = join(h.root, 'plain-project')
    const future = Date.now() + 60_000
    provideWorkspace(h.ctx, [], { p1: cwd, p2: `${cwd}\\` }, { p1: future, p2: future })
    expect(await h.locator.workspaceKeyFor('p1')).toBe(await h.locator.workspaceKeyFor('p2'))
    expect(await h.bindings.ensure('p1')).toBeNull()
    await h.bindings.setSessionRepo('p1', repo.repoId, cwd)
    expect(await h.bindings.ensure('p2')).toBe(repo.repoId)
    expect(await h.locator.workspaceKeyFor('p1')).toMatch(/^path:/)
  })

  it('restores bindings and workspace defaults from state files after a restart', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const repo = await h.manager.addRepository({ name: 'Wiki', location: join(h.root, 'wiki-repo') })
    provideWorkspace(h.ctx, [{ id: 'ws-restart', defaultEnvironmentId: 'env-restart', path: join(h.root, 'restart-project'), sessionIds: ['r1'] }], {})
    await h.bindings.ensure('r1')
    await h.bindings.setSessionRepo('r1', repo.repoId)
    const reStore = new StateStore(h.stateDir)
    await reStore.ready
    const reBindings = new SessionBindings(reStore, new SessionLocator(new Context()))
    expect((await reStore.read()).bindings['r1']?.repoId).toBe(repo.repoId)
    expect(await reBindings.ensure('r1')).toBe(repo.repoId)
    expect((await reStore.read()).defaults['workspace:ws-restart']?.repoId).toBe(repo.repoId)
  })
})

describe('global tools and session-scoped eligibility gate (AC-04)', () => {
  function fakeAgent(id: string, cwd: string, header: Record<string, unknown> = {}) {
    const calls: { filter: { deny: string[] } }[] = []
    let released = 0
    const agent = {
      session: { id, header: { cwd, ...header } },
      ctx: {
        tools: {
          restrict(filter: { deny: string[] }): () => void {
            calls.push({ filter })
            return () => { released += 1 }
          },
        },
      },
    }
    return { agent, calls, released: () => released }
  }

  it('restricts only sessions without a selected repository and releases the mask after selection', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const repo = await h.manager.addRepository({ name: 'Wiki', location: join(h.root, 'wiki-repo') })
    provideWorkspace(h.ctx, [{ id: 'ws-gate', defaultEnvironmentId: 'env-gate', path: '/gate-project', sessionIds: ['g1'] }], {})
    const fake = fakeAgent('g1', '/gate-project')
    ;(h.ctx as unknown as { provide(key: string, value: unknown): void }).provide('agents', { list: () => [fake.agent] })
    await h.gate.start()
    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]?.filter.deny).toEqual([...WIKI_TOOL_NAMES])
    await h.bindings.setSessionRepo('g1', repo.repoId)
    await h.gate.reconcileSession('g1')
    expect(fake.released()).toBe(1)
    expect(fake.calls).toHaveLength(1)
    await h.bindings.setSessionRepo('g1', null)
    await h.gate.reconcileSession('g1')
    expect(fake.calls).toHaveLength(2)
    h.gate.dispose()
    expect(fake.released()).toBe(2)
  })

  it('inherits a session repository and injection switches down every subagent level but not into ordinary forks', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const repoA = await h.manager.addRepository({ name: 'Wiki A', location: join(h.root, 'wiki-a') })
    const repoB = await h.manager.addRepository({ name: 'Wiki B', location: join(h.root, 'wiki-b') })
    const parent = fakeAgent('t-root', '/tree-project')
    const child = fakeAgent('t-child', '/tree-project', { origin: 'subagent', parentSession: 't-root' })
    const grandchild = fakeAgent('t-grand', '/tree-project', { origin: 'subagent', parentSession: 't-child' })
    const fork = fakeAgent('t-fork', '/tree-project', { parentSession: 't-root' })
    ;(h.ctx as unknown as { provide(key: string, value: unknown): void }).provide('agents', { list: () => [parent.agent, child.agent, grandchild.agent, fork.agent] })
    // A stale child-local binding from before this fix must never override the parent.
    await h.store.mutate((draft) => {
      draft.bindings['t-child'] = { repoId: repoB.repoId, injectMemoryPrompt: true, injectOverview: true, updatedAt: 'seed' }
    })
    await h.gate.start()
    expect(parent.calls).toHaveLength(1)
    expect(child.calls).toHaveLength(1)
    expect(grandchild.calls).toHaveLength(1)
    expect(fork.calls).toHaveLength(1)
    expect(await h.bindings.ensure('t-child')).toBeNull()
    expect(await h.bindings.ensure('t-grand')).toBeNull()

    await h.bindings.setSessionRepo('t-root', repoA.repoId)
    await h.gate.reconcileAll()
    expect(parent.released()).toBe(1)
    expect(child.released()).toBe(1)
    expect(grandchild.released()).toBe(1)
    expect(fork.released()).toBe(0)
    expect(await h.bindings.ensure('t-child')).toBe(repoA.repoId)
    expect(await h.bindings.ensure('t-grand')).toBe(repoA.repoId)
    expect(await h.bindings.ensure('t-fork')).toBeNull()

    // Switching through a subagent updates the shared owner binding for the whole tree.
    await h.bindings.setSessionRepo('t-grand', repoB.repoId)
    await h.gate.reconcileAll()
    expect(await h.bindings.ensure('t-root')).toBe(repoB.repoId)
    expect(await h.bindings.ensure('t-child')).toBe(repoB.repoId)
    expect(await h.bindings.ensure('t-grand')).toBe(repoB.repoId)
    expect(parent.calls).toHaveLength(1)
    expect(child.calls).toHaveLength(1)

    await h.bindings.setSessionInjections('t-root', { injectMemoryPrompt: false })
    expect((await h.bindings.ensureBinding('t-grand')).injectMemoryPrompt).toBe(false)
    expect((await h.bindings.ensureBinding('t-grand')).injectOverview).toBe(true)

    await h.bindings.setSessionRepo('t-root', null)
    await h.gate.reconcileAll()
    expect(parent.calls).toHaveLength(2)
    expect(child.calls).toHaveLength(2)
    expect(grandchild.calls).toHaveLength(2)
    expect(fork.calls).toHaveLength(1)
    h.gate.dispose()
    expect(parent.released()).toBe(2)
    expect(child.released()).toBe(2)
    expect(grandchild.released()).toBe(2)
    expect(fork.released()).toBe(1)
  })

  it('pins the repository at step start so a mid-step change waits for the next step', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const repo = await h.manager.addRepository({ name: 'Wiki', location: join(h.root, 'wiki-repo') })
    provideWorkspace(h.ctx, [{ id: 'ws-step', defaultEnvironmentId: 'env-step', path: '/step-project', sessionIds: ['st1'] }], {})
    expect(await h.gate.repoForCall('st1', false)).toBeNull()
    await h.gate.pinStep('st1', 1, 1)
    expect(await h.gate.repoForCall('st1', true)).toBeNull()
    await h.bindings.setSessionRepo('st1', repo.repoId)
    // The current step keeps the pinned null; the next step sees the new repository.
    expect(await h.gate.repoForCall('st1', true)).toBeNull()
    expect(await h.gate.repoForCall('st1', false)).toBe(repo.repoId)
    await h.gate.pinStep('st1', 1, 2)
    expect(await h.gate.repoForCall('st1', true)).toBe(repo.repoId)
  })
})

describe('service RPC surface and repo deletion availability (AC-03, AC-05)', () => {
  it('serves selection RPCs, tool calls, keeps deleted bindings unresolved, and persists', async () => {
    const root = await createHarness()
    onTestFinished(root.cleanup)
    const stateDir = root.stateDir
    const ctx = root.ctx
    const future = Date.now() + 60_000
    const rpcSessions: Record<string, string> = { u1: '/rpc-project', u2: '/rpc-project' }
    const rpcCreatedAt: Record<string, number> = { u1: 1, u2: 1 }
    const rpcWorkspaces: FakeWorkspace[] = [{ id: 'ws-rpc', defaultEnvironmentId: 'env-rpc', path: '/rpc-project', sessionIds: ['u1', 'u2'] }]
    provideWorkspace(ctx, rpcWorkspaces, rpcSessions, rpcCreatedAt)
    const service = new VicissitudePlumeService(ctx, { stateDir })
    await service.store.ready
    const snapshot = await service.addRepo({ name: 'RPC Wiki', location: join(root.root, 'rpc-wiki') })
    expect(snapshot.repos).toHaveLength(1)
    const repoId = snapshot.repos[0]!.repoId
    expect((await service.getSessionRepo('u1')).repoId).toBeNull()
    const selected = await service.setSessionRepo({ sessionId: 'u1', repoId })
    expect(selected.repoId).toBe(repoId)
    expect(selected.workspaceKey).toBe('workspace:ws-rpc')
    // u2 existed before this service instance loaded: selecting for u1 must not change u2.
    expect((await service.getSessionRepo('u2')).repoId).toBeNull()
    rpcSessions['u3'] = '/rpc-project'
    rpcCreatedAt['u3'] = future
    rpcWorkspaces[0]!.sessionIds.push('u3')
    expect((await service.getSessionRepo('u3')).repoId).toBe(repoId)
    const signal = new AbortController().signal
    await expect(service.toolSearch('nobody', false, { query: 'x' }, signal)).rejects.toMatchObject({ code: 'WIKI_NO_REPO_SELECTED' })
    const commit = await service.toolCommit('u1', false, {
      idempotencyKey: 'rpc-commit',
      operations: [{ op: 'create', title: 'RPC Page', path: 'wiki/rpc-page.md', body: 'Remember 记忆之羽.\n' }],
    }, signal)
    expect(commit.replayed).toBe(false)
    const found = await service.toolSearch('u3', false, { query: '记忆之羽' }, signal)
    expect(found.items[0]?.title).toBe('RPC Page')
    const logged = await service.toolHistory('u1', false, { pageId: commit.pages[0]!.pageId }, signal) as { versions: { actorSession: string | null }[] }
    expect(logged.versions[0]?.actorSession).toBe('u1')
    await service.deleteRepo(repoId)
    const picker = await service.getSessionRepo('u1')
    expect(picker.repoId).toBe(repoId)
    expect(picker.repos).toHaveLength(0)
    await expect(service.toolRead('u1', false, { ref: commit.pages[0]!.pageId }, signal)).rejects.toMatchObject({ code: 'WIKI_REPO_UNAVAILABLE' })
    // A fresh service over the same state directory restores the selection.
    const ctx2 = new Context()
    provideWorkspace(ctx2, [{ id: 'ws-rpc', defaultEnvironmentId: 'env-rpc', path: '/rpc-project', sessionIds: ['u1', 'u2', 'u3'] }], rpcSessions, rpcCreatedAt)
    const service2 = new VicissitudePlumeService(ctx2, { stateDir })
    await service2.store.ready
    expect((await service2.getSessionRepo('u1')).repoId).toBe(repoId)
    await ctx2.fiber.dispose()
  })
})
