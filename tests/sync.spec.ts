import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { agentEvents, assembleContextFor, type Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as VicissitudePlume from '../src/index.ts'
import type { VicissitudePlumeService } from '../src/service.ts'
import { executeWikiCommit } from '../src/wiki/commit.ts'
import { syncRemoteBranch } from '../src/repo/remote-sync.ts'
import { syncForBranch } from '../src/repo/manager.ts'
import { serializePage } from '../src/wiki/pages.ts'
import { searchCachePath } from '../src/wiki/search.ts'
import { WIKI_OVERVIEW_SECTION_NAME } from '../src/session/prompt-injection.ts'
import { createBareRemote, createHarness, commitAll, git, MemoryCredentials } from './helpers.ts'

function createOp(path: string, title: string, body: string) {
  return { op: 'create', title, path, body }
}

async function remotePair() {
  const a = await createHarness()
  onTestFinished(a.cleanup)
  const b = await createHarness()
  onTestFinished(b.cleanup)
  const bare = await createBareRemote(a.root)
  const url = pathToFileURL(bare).href
  const viewA = await a.manager.addRepository({ name: 'Sync Wiki A', location: url, autoPush: true })
  const viewB = await b.manager.addRepository({ name: 'Sync Wiki B', location: url, autoPush: true })
  return {
    a, b, bare, url, viewA, viewB,
    repoA: viewA.repoId, repoB: viewB.repoId,
    ctxA: { manager: a.manager, search: a.search, repoId: viewA.repoId, sessionId: 'session-sync-a' },
    ctxB: { manager: b.manager, search: b.search, repoId: viewB.repoId, sessionId: 'session-sync-b' },
  }
}

async function overviewOf(ctx: Context, agent: Agent): Promise<string> {
  const assembly = await ctx.systemPrompt.assemble(assembleContextFor(agent))
  return assembly.sections.find(section => section.name === WIKI_OVERVIEW_SECTION_NAME)?.text ?? ''
}

async function firePreStep(ctx: Context, agent: Agent, turn: number, step: number, signal: AbortSignal): Promise<string> {
  const decision = await agentEvents(ctx, agent).waterfall('agent/pre-step', {
    messages: [], turn, step, signal, modelSelection: { provider: 'mock', model: 'mock' },
  }, async () => ({ kind: 'enter' as const, messages: [] }))
  return decision.kind
}

async function mountServiceHost(stateDir: string, agentId: SessionId, cwd: string) {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
  ctx.reflect.provide('credentials', new MemoryCredentials())
  const harness = await mountAgentLoopTestHarness(ctx)
  const agent = await harness.create(agentId, { provider: 'mock', model: 'mock' }, { cwd })
  const fiber = await ctx.plugin(VicissitudePlume, { stateDir })
  const service = ctx.get('vicissitudePlume') as VicissitudePlumeService
  onTestFinished(async () => { await ctx.fiber.dispose().catch(() => undefined) })
  return { ctx, agent, fiber, service }
}

describe('event-driven remote fast-forward and wiki_commit preflight', () => {
  it('fast-forwards on the first agent/pre-step of a turn, rebuilds FTS + overview, skips substeps, survives network failure, and retries', async () => {
    const a = await createHarness()
    onTestFinished(a.cleanup)
    const bare = await createBareRemote(a.root)
    const url = pathToFileURL(bare).href
    const viewA = await a.manager.addRepository({ name: 'Event Wiki A', location: url, autoPush: true })
    const ctxA = { manager: a.manager, search: a.search, repoId: viewA.repoId, sessionId: 'session-event-a' }

    const hostRoot = await mkdtemp(join(tmpdir(), 'vp-sync-event-'))
    const project = join(hostRoot, 'project')
    await mkdir(project, { recursive: true })
    const ctx = new Context()
    onTestFinished(async () => {
      await ctx.fiber.dispose().catch(() => undefined)
      await rm(hostRoot, { recursive: true, force: true }).catch(() => undefined)
    })
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
    ctx.reflect.provide('credentials', new MemoryCredentials())
    const harness = await mountAgentLoopTestHarness(ctx)
    const agentId = SessionId('sync-event-agent')
    const agent = await harness.create(agentId, { provider: 'mock', model: 'mock' }, { cwd: project })
    await ctx.plugin(VicissitudePlume, { stateDir: join(hostRoot, 'state') })
    const service = ctx.get('vicissitudePlume') as VicissitudePlumeService
    const added = await service.addRepo({ name: 'Event Wiki B', location: url, autoPush: true })
    const repoB = added.repos.find(repo => repo.name === 'Event Wiki B')!.repoId
    const localB = added.repos.find(repo => repo.repoId === repoB)!.localPath
    await service.setSessionRepo({ sessionId: agentId, repoId: repoB })
    const signal = new AbortController().signal
    expect(await overviewOf(ctx, agent)).toBe('')

    const oldOverview = '# Overview\n\nOLDOVERVIEWWORD short index.'
    const c1 = await executeWikiCommit(ctxA, {
      idempotencyKey: 'event-seed-1',
      operations: [
        { op: 'create', title: 'Overview', path: 'wiki/overview.md', body: oldOverview },
        createOp('wiki/seed-sync.md', 'Seed Sync', 'ALPHASEEDWORD content.\n'),
      ],
    })
    const overviewPage = c1.pages.find(page => page.path === 'wiki/overview.md')!
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(c1.changeSetId)

    expect(await firePreStep(ctx, agent, 1, 1, signal)).toBe('enter')
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(c1.changeSetId)
    expect(await git(localB, ['status', '--porcelain'])).toBe('')
    expect(await overviewOf(ctx, agent)).toBe(oldOverview)
    let recordB = await service.manager.requireRecord(repoB)
    expect(recordB.sync.state).toBe('synced')
    expect(recordB.sync.lastError).toBeNull()
    const attemptsAfterC1 = recordB.sync.lastAttemptAt
    expect(attemptsAfterC1).not.toBeNull()

    const searchedSeed = await service.toolSearch(agentId, false, { query: 'ALPHASEEDWORD' }, signal)
    expect(searchedSeed.items.map(item => item.title)).toContain('Seed Sync')
    // The pre-step fast-forward already rebuilt the index, so the search reads it fresh.
    expect(searchedSeed.index.status).toBe('fresh')
    let cache = await service.search.inspectCache(repoB)
    expect(cache).toMatchObject({ exists: true, fresh: true, head: c1.changeSetId })

    const newOverview = '# Overview\n\nNEWOVERVIEWWORD short index.'
    const c2 = await executeWikiCommit(ctxA, {
      idempotencyKey: 'event-seed-2',
      operations: [
        { op: 'revise', pageId: overviewPage.pageId, baseRevision: overviewPage.revision, body: newOverview },
        createOp('wiki/beta-sync.md', 'Beta Sync', 'BETAMARKERWORD beta content.\n'),
      ],
    })

    // A later step of the same turn must not issue another fetch.
    expect(await firePreStep(ctx, agent, 1, 2, signal)).toBe('enter')
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(c1.changeSetId)
    expect(await overviewOf(ctx, agent)).toBe(oldOverview)
    recordB = await service.manager.requireRecord(repoB)
    expect(recordB.sync.lastAttemptAt).toBe(attemptsAfterC1)
    const stale = await service.toolSearch(agentId, false, { query: 'BETAMARKERWORD' }, signal)
    expect(stale.items).toHaveLength(0)

    // The first step of the next turn fetches, fast-forwards, and refreshes caches.
    expect(await firePreStep(ctx, agent, 2, 1, signal)).toBe('enter')
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(c2.changeSetId)
    expect(await git(localB, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(localB, 'wiki', 'beta-sync.md'))).toBe(true)
    cache = await service.search.inspectCache(repoB)
    expect(cache).toMatchObject({ exists: true, fresh: true, head: c2.changeSetId })
    const freshSearch = await service.toolSearch(agentId, false, { query: 'BETAMARKERWORD' }, signal)
    expect(freshSearch.items.map(item => item.title)).toContain('Beta Sync')
    expect(freshSearch.index.status).toBe('fresh')
    expect(freshSearch.head).toBe(c2.changeSetId)
    expect(await overviewOf(ctx, agent)).toBe(newOverview)

    // Fetch failure is recorded and never rejects the pre-step waterfall.
    await git(localB, ['remote', 'set-url', 'origin', pathToFileURL(join(a.root, 'missing-sync.git')).href])
    expect(await firePreStep(ctx, agent, 3, 1, signal)).toBe('enter')
    recordB = await service.manager.requireRecord(repoB)
    expect(recordB.sync.state).toBe('failed')
    expect(recordB.sync.lastErrorCode).toBe('WIKI_GIT_FAILED')
    expect(recordB.sync.lastError).toContain('remote update check failed')
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(c2.changeSetId)
    expect(await overviewOf(ctx, agent)).toBe(newOverview)

    // retrySync fetches, fast-forwards, then pushes; overview and search refresh.
    await git(localB, ['remote', 'set-url', 'origin', url])
    const thirdOverview = '# Overview\n\nTHIRDOVERVIEWWORD short index.'
    const revisedOverview = c2.pages.find(page => page.path === 'wiki/overview.md')!
    const c3 = await executeWikiCommit(ctxA, {
      idempotencyKey: 'event-seed-3',
      operations: [
        { op: 'revise', pageId: overviewPage.pageId, baseRevision: revisedOverview.revision, body: thirdOverview },
        createOp('wiki/gamma-sync.md', 'Gamma Sync', 'GAMMAMARKERWORD gamma content.\n'),
      ],
    })
    await service.retrySync(repoB)
    recordB = await service.manager.requireRecord(repoB)
    expect(recordB.sync.state).toBe('synced')
    expect(recordB.sync.lastError).toBeNull()
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(c3.changeSetId)
    expect(await overviewOf(ctx, agent)).toBe(thirdOverview)
    const gamma = await service.toolSearch(agentId, false, { query: 'GAMMAMARKERWORD' }, signal)
    expect(gamma.items.map(item => item.title)).toContain('Gamma Sync')
  }, 180_000)

  it('preflights origin inside wiki_commit for the target branch and createBranch default HEAD without divergence', async () => {
    const { a, b, bare, ctxA, ctxB, repoA, repoB } = await remotePair()
    const localA = (await a.manager.requireRecord(repoA)).localPath
    const localB = (await b.manager.requireRecord(repoB)).localPath
    const aFirst = await executeWikiCommit(ctxA, {
      idempotencyKey: 'preflight-a-first',
      operations: [createOp('wiki/a-first.md', 'A First', 'AFIRSTWORD from A.\n')],
    })
    expect(aFirst.sync.state).toBe('synced')
    expect(await git(localB, ['rev-parse', 'HEAD'])).not.toBe(aFirst.changeSetId)

    const bFirst = await executeWikiCommit(ctxB, {
      idempotencyKey: 'preflight-b-first',
      operations: [createOp('wiki/b-first.md', 'B First', 'BFIRSTWORD from B.\n')],
    })
    expect(bFirst.parentChangeSetId).toBe(aFirst.changeSetId)
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(bFirst.changeSetId)
    expect(await git(localB, ['rev-parse', 'HEAD^'])).toBe(aFirst.changeSetId)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(bFirst.changeSetId)
    expect(bFirst.sync.state).toBe('synced')
    expect(await git(localB, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(localB, 'wiki', 'a-first.md'))).toBe(true)
    expect(existsSync(join(localB, 'wiki', 'b-first.md'))).toBe(true)
    const searched = await b.search.search(repoB, { query: 'AFIRSTWORD' })
    expect(searched.items.map(item => item.title)).toContain('A First')
    expect(await git(localA, ['rev-parse', 'HEAD'])).toBe(aFirst.changeSetId)

    // A now fast-forwards B's pushed commit before committing its own child.
    const aSecond = await executeWikiCommit(ctxA, {
      idempotencyKey: 'preflight-a-second',
      operations: [createOp('wiki/a-second.md', 'A Second', 'ASECONDWORD from A.\n')],
    })
    expect(aSecond.parentChangeSetId).toBe(bFirst.changeSetId)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(aSecond.changeSetId)

    // createBranch first fast-forwards the default branch (checked out) and branches from its new HEAD.
    const feature = await executeWikiCommit(ctxB, {
      idempotencyKey: 'preflight-b-feature',
      branch: 'feature/preflight',
      createBranch: true,
      operations: [createOp('wiki/feature-preflight.md', 'Feature Preflight', 'FEATUREPREFLIGHT word.\n')],
    })
    expect(feature.createdBranch).toBe(true)
    expect(feature.branch).toBe('feature/preflight')
    expect(feature.parentChangeSetId).toBe(aSecond.changeSetId)
    expect(await git(localB, ['rev-parse', 'refs/heads/main'])).toBe(aSecond.changeSetId)
    expect(await git(localB, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(aSecond.changeSetId)
    expect(existsSync(join(localB, 'wiki', 'a-second.md'))).toBe(true)
    expect(existsSync(join(localB, 'wiki', 'feature-preflight.md'))).toBe(false)
    expect(await git(bare, ['rev-parse', 'refs/heads/feature/preflight'])).toBe(feature.changeSetId)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(aSecond.changeSetId)
    const recordB = await b.manager.requireRecord(repoB)
    expect(syncForBranch(recordB, 'feature/preflight').state).toBe('synced')
    expect(recordB.sync.state).toBe('synced')
  })

  it('keeps a local ahead pending commit and refuses a diverged wiki_commit without merging, rebasing, or overwriting', async () => {
    const { b, bare, ctxA, ctxB, repoB } = await remotePair()
    const localB = (await b.manager.requireRecord(repoB)).localPath
    const initialHead = await git(localB, ['rev-parse', 'HEAD'])
    await b.manager.updateRepository(repoB, { autoPush: false })
    const local = await executeWikiCommit(ctxB, {
      idempotencyKey: 'ahead-b-local',
      operations: [createOp('wiki/b-local.md', 'B Local', 'BLOCALWORD local only.\n')],
    })
    expect(local.sync.state).toBe('pending')
    expect(local.sync.commitsAhead).toBe(1)
    let recordB = await b.manager.requireRecord(repoB)
    expect(recordB.sync).toMatchObject({ state: 'pending', commitsAhead: 1, lastError: null })

    const ahead = await syncRemoteBranch({ manager: b.manager, search: b.search }, repoB)
    expect(ahead.status).toBe('ahead')
    expect(ahead.changed).toBe(false)
    expect(ahead.head).toBe(local.changeSetId)
    recordB = await b.manager.requireRecord(repoB)
    expect(recordB.sync).toMatchObject({ state: 'pending', commitsAhead: 1, lastError: null })
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(local.changeSetId)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(initialHead)
    expect(await git(localB, ['status', '--porcelain'])).toBe('')

    const remote = await executeWikiCommit(ctxA, {
      idempotencyKey: 'ahead-a-remote',
      operations: [createOp('wiki/a-remote.md', 'A Remote', 'AREMOTEWORD remote side.\n')],
    })
    expect(remote.parentChangeSetId).toBe(initialHead)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(remote.changeSetId)

    const diverged = await syncRemoteBranch({ manager: b.manager, search: b.search }, repoB)
    expect(diverged.status).toBe('diverged')
    expect(diverged.changed).toBe(false)
    recordB = await b.manager.requireRecord(repoB)
    expect(recordB.sync.state).toBe('diverged')
    expect(recordB.sync.lastErrorCode).toBe('WIKI_REMOTE_DIVERGED')
    expect(recordB.sync.commitsAhead).toBe(1)
    expect(recordB.sync.lastError).toContain('automatic merge, rebase, and force-push are disabled')
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(local.changeSetId)
    expect(await git(localB, ['rev-parse', 'refs/heads/main'])).toBe(local.changeSetId)
    expect(await git(localB, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(localB, 'wiki', 'a-remote.md'))).toBe(false)
    expect(existsSync(join(localB, 'wiki', 'b-local.md'))).toBe(true)

    await expect(executeWikiCommit(ctxB, {
      idempotencyKey: 'diverged-b-refused',
      operations: [createOp('wiki/b-after-divergence.md', 'B After', 'must not be written.\n')],
    })).rejects.toMatchObject({
      code: 'WIKI_REMOTE_DIVERGED',
      message: expect.stringContaining('nothing was committed or overwritten'),
    })
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(local.changeSetId)
    expect(await git(localB, ['rev-parse', 'refs/heads/main'])).toBe(local.changeSetId)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(remote.changeSetId)
    expect(await git(localB, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(localB, 'wiki', 'b-after-divergence.md'))).toBe(false)
    expect(await readFile(join(localB, 'wiki', 'b-local.md'), 'utf8')).toContain('BLOCALWORD')
    recordB = await b.manager.requireRecord(repoB)
    expect(recordB.sync.state).toBe('diverged')
    expect(recordB.sync.lastErrorCode).toBe('WIKI_REMOTE_DIVERGED')
    expect(recordB.sync.commitsAhead).toBe(1)
  })

  it('refuses to fast-forward a dirty or untracked checked-out worktree and leaves every local file untouched', async () => {
    const { b, bare, ctxA, ctxB, repoB } = await remotePair()
    const localB = (await b.manager.requireRecord(repoB)).localPath
    const before = await git(localB, ['rev-parse', 'HEAD'])
    const remote = await executeWikiCommit(ctxA, {
      idempotencyKey: 'dirty-a-remote',
      operations: [createOp('wiki/a-remote-dirty.md', 'A Remote Dirty', 'REMOTE DIRTY TARGET.\n')],
    })
    const indexPath = join(localB, 'wiki', 'index.md')
    const original = await readFile(indexPath, 'utf8')
    const dirtyEdit = original + '\nLOCAL DIRTY EDIT MUST SURVIVE\n'
    await writeFile(indexPath, dirtyEdit, 'utf8')
    await writeFile(join(localB, 'scratch-untracked.txt'), 'UNTRACKED MUST SURVIVE\n', 'utf8')

    let result = await syncRemoteBranch({ manager: b.manager, search: b.search }, repoB)
    expect(result.status).toBe('failed')
    expect(result.changed).toBe(false)
    expect(result.sync.state).toBe('failed')
    expect(result.sync.lastErrorCode).toBe('WIKI_WORKTREE_DIRTY')
    expect(result.sync.lastError).toContain('uncommitted or untracked changes')
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(before)
    expect(existsSync(join(localB, 'wiki', 'a-remote-dirty.md'))).toBe(false)
    expect(await readFile(indexPath, 'utf8')).toBe(dirtyEdit)
    expect(await readFile(join(localB, 'scratch-untracked.txt'), 'utf8')).toContain('UNTRACKED MUST SURVIVE')

    await expect(executeWikiCommit(ctxB, {
      idempotencyKey: 'dirty-b-blocked',
      operations: [createOp('wiki/dirty-blocked.md', 'Dirty Blocked', 'must not be written.\n')],
    })).rejects.toMatchObject({ code: 'WIKI_WORKTREE_DIRTY' })
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(before)
    expect(existsSync(join(localB, 'wiki', 'dirty-blocked.md'))).toBe(false)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(remote.changeSetId)
    expect(await readFile(indexPath, 'utf8')).toBe(dirtyEdit)
    expect(await readFile(join(localB, 'scratch-untracked.txt'), 'utf8')).toContain('UNTRACKED MUST SURVIVE')

    // Restore the tracked file but keep the untracked file: untracked alone still blocks.
    await writeFile(indexPath, original, 'utf8')
    result = await syncRemoteBranch({ manager: b.manager, search: b.search }, repoB)
    expect(result.status).toBe('failed')
    expect(result.sync.lastErrorCode).toBe('WIKI_WORKTREE_DIRTY')
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(before)
    expect(await git(localB, ['status', '--porcelain'])).toContain('?? scratch-untracked.txt')
    expect(existsSync(join(localB, 'scratch-untracked.txt'))).toBe(true)

    await rm(join(localB, 'scratch-untracked.txt'), { force: true })
    result = await syncRemoteBranch({ manager: b.manager, search: b.search }, repoB)
    expect(result).toMatchObject({ status: 'fast-forwarded', changed: true, worktreeUpdated: true, cacheRebuilt: true })
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(remote.changeSetId)
    expect(existsSync(join(localB, 'wiki', 'a-remote-dirty.md'))).toBe(true)
    expect(await git(localB, ['status', '--porcelain'])).toBe('')
  })

  it('fast-forwards a non-checked-out branch by ref only, rebuilds that branch cache, and preflights targeted commits', async () => {
    const { b, bare, ctxB, repoB } = await remotePair()
    const localB = (await b.manager.requireRecord(repoB)).localPath
    const mainHead = await git(localB, ['rev-parse', 'refs/heads/main'])
    const feature = await executeWikiCommit(ctxB, {
      idempotencyKey: 'feature-sync-start',
      branch: 'feature',
      createBranch: true,
      operations: [createOp('wiki/feature-first.md', 'Feature First', 'FEATUREFIRSTWORD feature only.\n')],
    })
    expect(feature.sync.state).toBe('synced')
    await b.search.search(repoB, { query: 'ALPHA', branch: 'main' })
    let mainCache = await b.search.inspectCache(repoB, 'main')
    expect(mainCache).toMatchObject({ exists: true, fresh: true, head: mainHead })
    let featureCache = await b.search.inspectCache(repoB, 'feature')
    expect(featureCache).toMatchObject({ exists: true, fresh: true, head: feature.changeSetId })

    const clone = join(b.root, 'feature-advance-clone')
    await git(b.root, ['clone', bare, clone])
    await git(clone, ['checkout', '-q', 'feature'])
    await writeFile(join(clone, 'wiki', 'feature-remote-one.md'), serializePage({
      pageId: 'pg_feature_remote_one', title: 'Feature Remote One', aliases: [], status: 'active', sources: [],
    }, 'FEATUREREMOTEONE word from another clone.\n'), 'utf8')
    await commitAll(clone, 'advance feature remotely')
    await git(clone, ['push', 'origin', 'HEAD:refs/heads/feature'])
    const advanced = await git(clone, ['rev-parse', 'HEAD'])
    expect(advanced).not.toBe(feature.changeSetId)

    const synced = await syncRemoteBranch({ manager: b.manager, search: b.search }, repoB, 'feature')
    expect(synced).toMatchObject({ status: 'fast-forwarded', changed: true, worktreeUpdated: false, cacheRebuilt: true })
    expect(await git(localB, ['rev-parse', 'refs/heads/feature'])).toBe(advanced)
    expect(await git(localB, ['rev-parse', 'refs/heads/main'])).toBe(mainHead)
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(mainHead)
    expect(await git(localB, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
    expect(await git(localB, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(localB, 'wiki', 'feature-remote-one.md'))).toBe(false)
    featureCache = await b.search.inspectCache(repoB, 'feature')
    expect(featureCache).toMatchObject({ exists: true, fresh: true, head: advanced })
    mainCache = await b.search.inspectCache(repoB, 'main')
    expect(mainCache).toMatchObject({ exists: true, fresh: true, head: mainHead })
    const found = await b.search.search(repoB, { query: 'FEATUREREMOTEONE', branch: 'feature' })
    expect(found.items.map(item => item.title)).toContain('Feature Remote One')
    expect(found.index.status).toBe('fresh')
    let recordB = await b.manager.requireRecord(repoB)
    expect(syncForBranch(recordB, 'feature').state).toBe('synced')
    expect(recordB.sync.state).toBe('synced')

    // Advance feature again and commit through wiki_commit: target branch is
    // fast-forwarded inside the preflight, then committed on top without checkout.
    await writeFile(join(clone, 'wiki', 'feature-remote-two.md'), serializePage({
      pageId: 'pg_feature_remote_two', title: 'Feature Remote Two', aliases: [], status: 'active', sources: [],
    }, 'FEATUREREMOTETWO second remote page.\n'), 'utf8')
    await commitAll(clone, 'advance feature remotely again')
    await git(clone, ['push', 'origin', 'HEAD:refs/heads/feature'])
    const advancedAgain = await git(clone, ['rev-parse', 'HEAD'])
    const committed = await executeWikiCommit(ctxB, {
      idempotencyKey: 'feature-sync-commit',
      branch: 'feature',
      operations: [createOp('wiki/feature-second.md', 'Feature Second', 'FEATURESECOND from B.\n')],
    })
    expect(committed.branch).toBe('feature')
    expect(committed.parentChangeSetId).toBe(advancedAgain)
    expect(committed.sync.state).toBe('synced')
    expect(await git(localB, ['rev-parse', 'refs/heads/feature'])).toBe(committed.changeSetId)
    expect(await git(localB, ['rev-parse', 'refs/heads/main'])).toBe(mainHead)
    expect(await git(localB, ['rev-parse', 'HEAD'])).toBe(mainHead)
    expect(await git(localB, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(localB, 'wiki', 'feature-second.md'))).toBe(false)
    expect(existsSync(join(localB, 'wiki', 'feature-remote-two.md'))).toBe(false)
    expect(await git(bare, ['rev-parse', 'refs/heads/feature'])).toBe(committed.changeSetId)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(mainHead)
    recordB = await b.manager.requireRecord(repoB)
    expect(syncForBranch(recordB, 'feature').state).toBe('synced')
    expect(recordB.sync.state).toBe('synced')
  })

  it('leaves local repositories without origin working and uses generic git fetch for non-GitHub HTTPS remotes', async () => {
    const local = await createHarness()
    onTestFinished(local.cleanup)
    const localView = await local.manager.addRepository({ name: 'No Origin Wiki', location: join(local.root, 'local-wiki') })
    const localCtx = { manager: local.manager, search: local.search, repoId: localView.repoId, sessionId: 'session-local' }
    const noOrigin = await syncRemoteBranch({ manager: local.manager, search: local.search }, localView.repoId)
    expect(noOrigin).toMatchObject({ status: 'no-origin', changed: false, worktreeUpdated: false })
    const localCommit = await executeWikiCommit(localCtx, {
      idempotencyKey: 'no-origin-commit',
      operations: [createOp('wiki/local-only.md', 'Local Only', 'LOCALONLYWORD.\n')],
    })
    expect(localCommit.sync.state).toBe('idle')
    expect(await git(localView.localPath, ['rev-parse', 'HEAD'])).toBe(localCommit.changeSetId)
    expect(existsSync(join(localView.localPath, 'wiki', 'local-only.md'))).toBe(true)

    const { b, bare, url, ctxA, ctxB, repoB } = await remotePair()
    const localB = (await b.manager.requireRecord(repoB)).localPath
    const fakeHttps = 'https://git.example.test/team/wiki.git'
    await git(localB, ['remote', 'set-url', 'origin', fakeHttps])
    await git(localB, ['config', '--local', `url.${url}.insteadOf`, fakeHttps])
    const remote = await executeWikiCommit(ctxA, {
      idempotencyKey: 'generic-a-remote',
      operations: [createOp('wiki/generic-remote.md', 'Generic Remote', 'GENERICREMOTEWORD.\n')],
    })
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(remote.changeSetId)
    const bCommit = await executeWikiCommit(ctxB, {
      idempotencyKey: 'generic-b-commit',
      operations: [createOp('wiki/generic-local.md', 'Generic Local', 'GENERICLOCALWORD.\n')],
    })
    expect(bCommit.parentChangeSetId).toBe(remote.changeSetId)
    expect(bCommit.sync.state).toBe('synced')
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(bCommit.changeSetId)
    expect(await git(localB, ['config', '--get', 'remote.origin.url'])).toBe(fakeHttps)
    expect(await git(localB, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(localB, 'wiki', 'generic-remote.md'))).toBe(true)
  })

  it('pulls every configured repository default branch once during startup without blocking init, rebuilds FTS + overview, and records per-repo failures', async () => {
    const hostRoot = await mkdtemp(join(tmpdir(), 'vp-startup-sync-'))
    const project = join(hostRoot, 'project')
    await mkdir(project, { recursive: true })
    const stateDir = join(hostRoot, 'state')
    onTestFinished(async () => { await rm(hostRoot, { recursive: true, force: true }).catch(() => undefined) })
    const a = await createHarness()
    onTestFinished(a.cleanup)
    const bare = await createBareRemote(a.root)
    const url = pathToFileURL(bare).href
    const viewA = await a.manager.addRepository({ name: 'Startup Wiki A', location: url, autoPush: true })
    const ctxA = { manager: a.manager, search: a.search, repoId: viewA.repoId, sessionId: 'session-startup-a' }
    const oldOverview = '# Overview\n\nSTARTUPOLD overview word.'
    const c1 = await executeWikiCommit(ctxA, {
      idempotencyKey: 'startup-seed',
      operations: [
        { op: 'create', title: 'Overview', path: 'wiki/overview.md', body: oldOverview },
        createOp('wiki/startup-seed.md', 'Startup Seed', 'STARTUPSEEDWORD seed.\n'),
      ],
    })
    const overviewPage = c1.pages.find(page => page.path === 'wiki/overview.md')!
    const agentId = SessionId('startup-sync-agent')

    // First load configures two repositories and a selected Session; then the
    // process goes away, mimicking a DSH restart.
    let host = await mountServiceHost(stateDir, agentId, project)
    const added = await host.service.addRepo({ name: 'Startup Good', location: url, autoPush: true })
    const good = added.repos.find(repo => repo.name === 'Startup Good')!
    const addedBad = await host.service.addRepo({ name: 'Startup Bad', location: url, autoPush: true })
    const bad = addedBad.repos.find(repo => repo.name === 'Startup Bad')!
    await git(bad.localPath, ['remote', 'set-url', 'origin', pathToFileURL(join(a.root, 'missing-startup.git')).href])
    await host.service.setSessionRepo({ sessionId: agentId, repoId: good.repoId })
    await host.service.startupSync
    await host.ctx.fiber.dispose()

    const newOverview = '# Overview\n\nSTARTUPNEW overview word.'
    const c2 = await executeWikiCommit(ctxA, {
      idempotencyKey: 'startup-new',
      operations: [
        { op: 'revise', pageId: overviewPage.pageId, baseRevision: overviewPage.revision, body: newOverview },
        createOp('wiki/startup-new.md', 'Startup New', 'STARTUPNEWWORD new.\n'),
      ],
    })
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(c2.changeSetId)

    // Real startup path: mounting the plugin launches the non-blocking pass.
    host = await mountServiceHost(stateDir, agentId, project)
    expect(host.service.startupSync).toBeInstanceOf(Promise)
    await host.service.startupSync
    const goodRecord = await host.service.manager.requireRecord(good.repoId)
    expect(await git(goodRecord.localPath, ['rev-parse', 'HEAD'])).toBe(c2.changeSetId)
    expect(await git(goodRecord.localPath, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(goodRecord.localPath, 'wiki', 'startup-new.md'))).toBe(true)
    expect(await host.service.search.inspectCache(good.repoId)).toMatchObject({ exists: true, fresh: true, head: c2.changeSetId })
    expect(await overviewOf(host.ctx, host.agent)).toBe(newOverview)
    const found = await host.service.toolSearch(agentId, false, { query: 'STARTUPNEWWORD' }, new AbortController().signal)
    expect(found.items.map(item => item.title)).toContain('Startup New')
    expect(found.index.status).toBe('fresh')

    const badRecord = await host.service.manager.requireRecord(bad.repoId)
    expect(badRecord.sync.state).toBe('failed')
    expect(badRecord.sync.lastErrorCode).toBe('WIKI_GIT_FAILED')
    expect(badRecord.sync.lastError).toContain('remote update check failed')
    expect(await git(badRecord.localPath, ['rev-parse', 'HEAD'])).not.toBe(c2.changeSetId)
  }, 240_000)

  it('pullRepo rebuilds the index even when up to date, fast-forwards behind branches, keeps local-ahead pending without pushing, and rejects diverged histories while still ensuring cache freshness', async () => {
    const hostRoot = await mkdtemp(join(tmpdir(), 'vp-manual-pull-'))
    const project = join(hostRoot, 'project')
    await mkdir(project, { recursive: true })
    const stateDir = join(hostRoot, 'state')
    onTestFinished(async () => { await rm(hostRoot, { recursive: true, force: true }).catch(() => undefined) })
    const a = await createHarness()
    onTestFinished(a.cleanup)
    const bare = await createBareRemote(a.root)
    const url = pathToFileURL(bare).href
    const viewA = await a.manager.addRepository({ name: 'Manual Pull A', location: url, autoPush: true })
    const ctxA = { manager: a.manager, search: a.search, repoId: viewA.repoId, sessionId: 'session-manual-a' }
    const oldOverview = '# Overview\n\nPULLOLD overview word.'
    const c1 = await executeWikiCommit(ctxA, {
      idempotencyKey: 'pull-seed',
      operations: [
        { op: 'create', title: 'Overview', path: 'wiki/overview.md', body: oldOverview },
        createOp('wiki/pull-seed.md', 'Pull Seed', 'PULLSEEDWORD seed.\n'),
      ],
    })
    const overviewPage = c1.pages.find(page => page.path === 'wiki/overview.md')!
    const agentId = SessionId('manual-pull-agent')
    const host = await mountServiceHost(stateDir, agentId, project)
    await host.service.startupSync
    const added = await host.service.addRepo({ name: 'Manual Pull B', location: url, autoPush: true })
    const repo = added.repos.find(candidate => candidate.name === 'Manual Pull B')!
    const local = repo.localPath
    await host.service.setSessionRepo({ sessionId: agentId, repoId: repo.repoId })
    const signal = new AbortController().signal
    expect(await git(local, ['rev-parse', 'HEAD'])).toBe(c1.changeSetId)
    expect(await overviewOf(host.ctx, host.agent)).toBe(oldOverview)
    const events: Record<string, unknown>[] = []
    ;(host.ctx as unknown as { on(event: string, listener: (payload: Record<string, unknown>) => void): unknown })
      .on('vicissitude-plume/change', payload => { events.push(payload) })

    // Up to date: pullRepo still force-checks a missing/stale index.
    const seeded = await host.service.toolSearch(agentId, false, { query: 'PULLSEEDWORD' }, signal)
    expect(seeded.items.map(item => item.title)).toContain('Pull Seed')
    expect(seeded.index.status).toBe('rebuilt')
    const cacheFile = searchCachePath(local, 'main', 'main')
    await rm(cacheFile, { force: true })
    expect(await host.service.search.inspectCache(repo.repoId)).toMatchObject({ exists: false })
    const upToDateSnapshot = await host.service.pullRepo(repo.repoId)
    expect(upToDateSnapshot.repos.find(candidate => candidate.repoId === repo.repoId)?.head).toBe(c1.changeSetId)
    expect(await host.service.search.inspectCache(repo.repoId)).toMatchObject({ exists: true, fresh: true, head: c1.changeSetId })
    let record = await host.service.manager.requireRecord(repo.repoId)
    expect(record.sync.state).toBe('synced')
    expect(record.sync.lastAttemptAt).not.toBeNull()
    expect(events.some(event => event['action'] === 'repo-pulled' && event['branch'] === 'main')).toBe(true)

    // Behind: a checked-out default branch fast-forwards, refreshes FTS + overview, never pushes.
    const newOverview = '# Overview\n\nPULLNEW overview word.'
    const c2 = await executeWikiCommit(ctxA, {
      idempotencyKey: 'pull-new',
      operations: [
        { op: 'revise', pageId: overviewPage.pageId, baseRevision: overviewPage.revision, body: newOverview },
        createOp('wiki/pull-beta.md', 'Pull Beta', 'PULLBETAWORD beta.\n'),
      ],
    })
    const pulled = await host.service.pullRepo(repo.repoId)
    expect(pulled.repos.find(candidate => candidate.repoId === repo.repoId)?.head).toBe(c2.changeSetId)
    expect(await git(local, ['rev-parse', 'HEAD'])).toBe(c2.changeSetId)
    expect(await git(local, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(local, 'wiki', 'pull-beta.md'))).toBe(true)
    expect(await host.service.search.inspectCache(repo.repoId)).toMatchObject({ exists: true, fresh: true, head: c2.changeSetId })
    expect(await overviewOf(host.ctx, host.agent)).toBe(newOverview)
    const beta = await host.service.toolSearch(agentId, false, { query: 'PULLBETAWORD' }, signal)
    expect(beta.items.map(item => item.title)).toContain('Pull Beta')
    expect(beta.index.status).toBe('fresh')
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(c2.changeSetId)

    // Local ahead: pullRepo succeeds, leaves the local commit pending, and does not push.
    await host.service.updateRepo({ repoId: repo.repoId, patch: { autoPush: false } })
    const localCommit = await host.service.toolCommit(agentId, false, {
      idempotencyKey: 'pull-local-ahead',
      operations: [createOp('wiki/pull-local.md', 'Pull Local', 'PULLLOCALWORD local only.\n')],
    }, signal)
    expect(localCommit.sync.state).toBe('pending')
    expect(localCommit.sync.commitsAhead).toBe(1)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(c2.changeSetId)
    const aheadSnapshot = await host.service.pullRepo(repo.repoId)
    expect(aheadSnapshot.repos.find(candidate => candidate.repoId === repo.repoId)?.head).toBe(localCommit.changeSetId)
    expect(await git(local, ['rev-parse', 'HEAD'])).toBe(localCommit.changeSetId)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(c2.changeSetId)
    record = await host.service.manager.requireRecord(repo.repoId)
    expect(record.sync).toMatchObject({ state: 'pending', commitsAhead: 1 })
    expect(await host.service.search.inspectCache(repo.repoId)).toMatchObject({ exists: true, fresh: true, head: localCommit.changeSetId })

    // Diverged: strict rejection preserves HEAD/worktree/remote, still checks the cache, and emits no success.
    const c3 = await executeWikiCommit(ctxA, {
      idempotencyKey: 'pull-remote-diverge',
      operations: [createOp('wiki/pull-remote.md', 'Pull Remote', 'PULLREMOTEWORD.\n')],
    })
    await rm(cacheFile, { force: true })
    const beforeEvents = events.length
    await expect(host.service.pullRepo(repo.repoId)).rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_REMOTE_DIVERGED' })
    expect(await git(local, ['rev-parse', 'HEAD'])).toBe(localCommit.changeSetId)
    expect(await git(local, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(local, 'wiki', 'pull-remote.md'))).toBe(false)
    expect(existsSync(join(local, 'wiki', 'pull-local.md'))).toBe(true)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(c3.changeSetId)
    record = await host.service.manager.requireRecord(repo.repoId)
    expect(record.sync.state).toBe('diverged')
    expect(record.sync.lastErrorCode).toBe('WIKI_REMOTE_DIVERGED')
    expect(await host.service.search.inspectCache(repo.repoId)).toMatchObject({ exists: true, fresh: true, head: localCommit.changeSetId })
    expect(events.slice(beforeEvents).some(event => event['action'] === 'repo-pulled')).toBe(false)

    // A local repository with no origin is a successful no-op that still ensures its cache.
    const localAdded = await host.service.addRepo({ name: 'Manual Local', location: join(hostRoot, 'manual-local') })
    const localRepo = localAdded.repos.find(candidate => candidate.name === 'Manual Local')!
    await rm(searchCachePath(localRepo.localPath, 'main', 'main'), { force: true })
    const localSnapshot = await host.service.pullRepo(localRepo.repoId)
    expect(localSnapshot.repos.find(candidate => candidate.repoId === localRepo.repoId)?.head).toBe(localRepo.head)
    const localRecord = await host.service.manager.requireRecord(localRepo.repoId)
    expect(localRecord.sync.state).toBe('idle')
    expect(await host.service.search.inspectCache(localRepo.repoId)).toMatchObject({ exists: true, fresh: true })
  }, 300_000)

  it('pullRepo reports fetch authentication failures without touching HEAD and still ensures the search cache', async () => {
    const hostRoot = await mkdtemp(join(tmpdir(), 'vp-pull-auth-'))
    const project = join(hostRoot, 'project')
    await mkdir(project, { recursive: true })
    const stateDir = join(hostRoot, 'state')
    onTestFinished(async () => { await rm(hostRoot, { recursive: true, force: true }).catch(() => undefined) })
    const a = await createHarness()
    onTestFinished(a.cleanup)
    const bare = await createBareRemote(a.root)
    const url = pathToFileURL(bare).href
    const viewA = await a.manager.addRepository({ name: 'Auth Wiki A', location: url, autoPush: true })
    const ctxA = { manager: a.manager, search: a.search, repoId: viewA.repoId, sessionId: 'session-auth-a' }
    await executeWikiCommit(ctxA, {
      idempotencyKey: 'auth-seed',
      operations: [createOp('wiki/auth-seed.md', 'Auth Seed', 'AUTHSEEDWORD.\n')],
    })
    const agentId = SessionId('pull-auth-agent')
    const host = await mountServiceHost(stateDir, agentId, project)
    await host.service.startupSync
    const added = await host.service.addRepo({ name: 'Auth Pull B', location: url, autoPush: true })
    const repo = added.repos.find(candidate => candidate.name === 'Auth Pull B')!
    const local = repo.localPath
    await host.service.setSessionRepo({ sessionId: agentId, repoId: repo.repoId })
    const headBefore = await git(local, ['rev-parse', 'HEAD'])

    const server = createServer((_request, response) => {
      response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="wiki"' })
      response.end('authentication required')
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => { resolve() })
    })
    onTestFinished(() => new Promise<void>(resolve => { server.close(() => { resolve() }) }))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('test HTTP server has no port')
    await rm(searchCachePath(local, 'main', 'main'), { force: true })
    await git(local, ['remote', 'set-url', 'origin', `http://127.0.0.1:${String(address.port)}/wiki.git`])
    await expect(host.service.pullRepo(repo.repoId)).rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_AUTH_FAILED' })
    expect(await git(local, ['rev-parse', 'HEAD'])).toBe(headBefore)
    expect(await git(local, ['status', '--porcelain'])).toBe('')
    const record = await host.service.manager.requireRecord(repo.repoId)
    expect(record.sync.state).toBe('failed')
    expect(record.sync.lastErrorCode).toBe('WIKI_AUTH_FAILED')
    expect(record.sync.lastError).toContain('remote update check failed')
    expect(await host.service.search.inspectCache(repo.repoId)).toMatchObject({ exists: true, fresh: true, head: headBefore })
  }, 180_000)
})
