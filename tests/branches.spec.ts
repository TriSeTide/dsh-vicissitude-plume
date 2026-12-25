import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { onTestFinished } from 'vitest'
import { describe, expect, it } from 'vitest'
import { createBareRemote, createHarness, commitAll, git } from './helpers.ts'
import { branchRequestFingerprint, executeWikiCommit, legacyRequestFingerprint, normalizeCommitNote } from '../src/wiki/commit.ts'
import { newPageId, serializePage } from '../src/wiki/pages.ts'
import { runGit } from '../src/repo/git.ts'
import { cacheDirFor, searchCachePath } from '../src/wiki/search.ts'
import { syncForBranch } from '../src/repo/manager.ts'
import { VicissitudePlumeService } from '../src/service.ts'
import { StateStore } from '../src/state.ts'
import type { SyncState } from '../src/types.ts'

async function setup() {
  const h = await createHarness()
  onTestFinished(h.cleanup)
  const view = await h.manager.addRepository({ name: 'Branch Wiki', location: join(h.root, 'branch-wiki') })
  const ctx = { manager: h.manager, search: h.search, repoId: view.repoId, sessionId: 'session-branch' }
  const seeded = await executeWikiCommit(ctx, {
    idempotencyKey: 'seed-default',
    operations: [{ op: 'create', tempKey: 'seed', title: 'Default Seed', kind: 'topic', path: 'wiki/default-seed.md', body: 'ALPHA default content.\n' }],
  })
  const seedPage = seeded.pages[0]!
  return { h, view, ctx, repoId: view.repoId, localPath: view.localPath, seeded, seedPage }
}

function createOp(path: string, title: string, body: string) {
  return { op: 'create', title, path, body }
}

/** Build a pre-multibranch commit fixture: legacy fingerprint, no Target-Branch trailer. */
async function createLegacyCommit(params: {
  localPath: string; branch: string; parentHead: string; key: string; fingerprint: string;
  note?: string | undefined; sessionId: string; path: string; title: string; body: string
}): Promise<string> {
  const token = String(process.pid) + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  const dir = join(params.localPath, '.cache', 'llm-wiki')
  await mkdir(dir, { recursive: true })
  const index = join(dir, 'legacy-' + token + '.index')
  const messageFile = join(dir, 'legacy-' + token + '.message')
  try {
    const content = serializePage({
      pageId: newPageId(), title: params.title, aliases: [], status: 'active', sources: [],
    }, params.body)
    const blob = (await runGit(['hash-object', '-w', '--stdin'], { cwd: params.localPath, input: content })).stdout.toString('utf8').trim()
    const env = { GIT_INDEX_FILE: index }
    await runGit(['read-tree', params.parentHead], { cwd: params.localPath, env })
    await runGit(['update-index', '--add', '--cacheinfo', '100644', blob, params.path], { cwd: params.localPath, env })
    const tree = (await runGit(['write-tree'], { cwd: params.localPath, env })).stdout.toString('utf8').trim()
    const lines = ['wiki: create 1', '']
    if (params.note !== undefined && params.note !== '') lines.push(params.note, '')
    lines.push('Actor-Session: ' + params.sessionId, 'Idempotency-Key: ' + params.key, 'Request-Fingerprint: ' + params.fingerprint)
    await writeFile(messageFile, lines.join('\n') + '\n', 'utf8')
    const commit = (await runGit(['commit-tree', tree, '-p', params.parentHead, '-F', messageFile], { cwd: params.localPath })).stdout.toString('utf8').trim()
    await runGit(['update-ref', 'refs/heads/' + params.branch, commit, params.parentHead], { cwd: params.localPath })
    // Legacy commits were only produced for the checked-out branch; sync the test worktree/index.
    await runGit(['read-tree', '-m', '-u', params.parentHead, commit], { cwd: params.localPath })
    return commit
  } finally {
    await rm(index, { force: true }).catch(() => undefined)
    await rm(messageFile, { force: true }).catch(() => undefined)
  }
}

describe('branch parameter defaults and read surfaces', () => {
  it('falls back to the repository default branch for search, read, history, list and lint', async () => {
    const { h, repoId, seeded, seedPage } = await setup()
    const searched = await h.search.search(repoId, { query: 'ALPHA' })
    expect(searched.branch).toBe('main')
    expect(searched.head).toBe(seeded.changeSetId)
    expect(searched.items.map(item => item.pageId)).toContain(seedPage.pageId)

    const explicit = await h.search.search(repoId, { query: 'ALPHA', branch: 'main' })
    expect(explicit.branch).toBe('main')
    expect(explicit.head).toBe(seeded.changeSetId)

    const read = await h.wiki.read(repoId, { ref: seedPage.pageId }) as Record<string, unknown>
    expect(read['branch']).toBe('main')
    expect(read['revision']).toBe(seedPage.revision)
    expect(String(read['body'])).toContain('ALPHA default content.')

    const history = await h.wiki.history(repoId, { pageId: seedPage.pageId }) as { branch: string; versions: { changeSetId: string }[] }
    expect(history.branch).toBe('main')
    expect(history.versions[0]?.changeSetId).toBe(seeded.changeSetId)

    const listed = await h.wiki.listPages(repoId)
    expect(listed.branch).toBe('main')
    expect(listed.head).toBe(seeded.changeSetId)
    expect(listed.availableBranches).toEqual(['main'])
    expect(listed.pages.map(page => page.pageId)).toContain(seedPage.pageId)

    const lint = await h.wiki.lint(repoId) as { branch: string; head: string; availableBranches: string[]; pageCount: number }
    expect(lint.branch).toBe('main')
    expect(lint.head).toBe(seeded.changeSetId)
    expect(lint.availableBranches).toEqual(['main'])
    expect(lint.pageCount).toBe(2)

    const commit = await executeWikiCommit({ manager: h.manager, search: h.search, repoId, sessionId: 'session-branch' }, {
      idempotencyKey: 'default-fallback-commit',
      operations: [createOp('wiki/default-fallback.md', 'Default Fallback', 'DEFAULT FALLBACK BODY.\n')],
    })
    expect(commit.branch).toBe('main')
    expect(commit.createdBranch).toBe(false)
    expect(commit.parentChangeSetId).toBe(seeded.changeSetId)
  })
})

describe('multi-branch reads and writes', () => {
  it('reads and commits a non-checked-out branch without touching the worktree or losing dirty edits', async () => {
    const { h, ctx, repoId, localPath, seeded, seedPage } = await setup()
    const seededHead = seeded.changeSetId

    const created = await executeWikiCommit(ctx, {
      idempotencyKey: 'feature-start',
      branch: 'feature',
      createBranch: true,
      operations: [createOp('wiki/feature-seed.md', 'Feature Seed', 'BETA feature-only marker.\n')],
    })
    const featurePage = created.pages[0]!
    expect(created.branch).toBe('feature')
    expect(created.createdBranch).toBe(true)
    expect(created.parentChangeSetId).toBe(seededHead)
    expect(await git(localPath, ['rev-parse', 'refs/heads/feature'])).toBe(created.changeSetId)
    expect(await git(localPath, ['rev-parse', 'refs/heads/main'])).toBe(seededHead)
    expect(await git(localPath, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
    expect(existsSync(join(localPath, 'wiki', 'feature-seed.md'))).toBe(false)
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')

    const featureHit = await h.search.search(repoId, { query: 'BETA', branch: 'feature' })
    expect(featureHit.branch).toBe('feature')
    expect(featureHit.head).toBe(created.changeSetId)
    expect(featureHit.items.map(item => item.pageId)).toContain(featurePage.pageId)
    const mainMiss = await h.search.search(repoId, { query: 'BETA' })
    expect(mainMiss.branch).toBe('main')
    expect(mainMiss.items).toEqual([])

    const readFeature = await h.wiki.read(repoId, { ref: featurePage.pageId, branch: 'feature' }) as Record<string, unknown>
    expect(readFeature['branch']).toBe('feature')
    expect(String(readFeature['body'])).toContain('BETA feature-only marker.')
    expect(readFeature['revision']).toBe(featurePage.revision)

    const historyFeature = await h.wiki.history(repoId, { pageId: featurePage.pageId, branch: 'feature' }) as { branch: string; versions: { changeSetId: string }[] }
    expect(historyFeature.branch).toBe('feature')
    expect(historyFeature.versions[0]?.changeSetId).toBe(created.changeSetId)

    const lintFeature = await h.wiki.lint(repoId, 'feature') as { branch: string; head: string; availableBranches: string[] }
    expect(lintFeature.branch).toBe('feature')
    expect(lintFeature.head).toBe(created.changeSetId)
    expect(lintFeature.availableBranches).toEqual(['feature', 'main'])

    const listedFeature = await h.wiki.listPages(repoId, false, 'feature')
    expect(listedFeature.branch).toBe('feature')
    expect(listedFeature.availableBranches).toEqual(['feature', 'main'])
    expect(listedFeature.pages.map(page => page.pageId)).toContain(featurePage.pageId)
    const listedMain = await h.wiki.listPages(repoId)
    expect(listedMain.pages.map(page => page.pageId)).not.toContain(featurePage.pageId)

    // Dirty the checked-out main worktree. A commit on another branch must not care
    // and must not overwrite these edits.
    const dirtyFile = join(localPath, 'wiki', 'default-seed.md')
    const before = await readFile(dirtyFile, 'utf8')
    const dirty = before + '\nUSER LOCAL EDIT\n'
    await writeFile(dirtyFile, dirty, 'utf8')
    await writeFile(join(localPath, 'user-notes.txt'), 'keep me\n', 'utf8')

    const revised = await executeWikiCommit(ctx, {
      idempotencyKey: 'feature-revise',
      branch: 'feature',
      operations: [{ op: 'revise', pageId: featurePage.pageId, baseRevision: featurePage.revision, body: 'BETA feature-only marker v2.\n' }],
    })
    expect(revised.branch).toBe('feature')
    expect(revised.parentChangeSetId).toBe(created.changeSetId)
    expect(revised.changeSetId).not.toBe(created.changeSetId)
    expect(await git(localPath, ['rev-parse', 'refs/heads/feature'])).toBe(revised.changeSetId)
    expect(await git(localPath, ['rev-parse', 'refs/heads/main'])).toBe(seededHead)
    expect(await git(localPath, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
    expect(await readFile(dirtyFile, 'utf8')).toBe(dirty)
    expect(await readFile(join(localPath, 'user-notes.txt'), 'utf8')).toBe('keep me\n')
    expect(existsSync(join(localPath, 'wiki', 'feature-seed.md'))).toBe(false)
    const porcelain = await git(localPath, ['status', '--porcelain'])
    expect(porcelain).toContain('wiki/default-seed.md')
    expect(porcelain).toContain('user-notes.txt')

    // The checked-out branch keeps its old dirty-worktree protection.
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'default-while-dirty',
      operations: [createOp('wiki/default-blocked.md', 'Blocked', 'blocked\n')],
    })).rejects.toMatchObject({ code: 'WIKI_WORKTREE_DIRTY' })
    expect(await git(localPath, ['rev-parse', 'refs/heads/main'])).toBe(seededHead)

    await writeFile(dirtyFile, before, 'utf8')
    await rm(join(localPath, 'user-notes.txt'))
    const mainNext = await executeWikiCommit(ctx, {
      idempotencyKey: 'default-after-dirty',
      operations: [createOp('wiki/default-next.md', 'Default Next', 'default next\n')],
    })
    expect(mainNext.branch).toBe('main')
    expect(mainNext.parentChangeSetId).toBe(seededHead)
    expect(await git(localPath, ['rev-parse', 'refs/heads/feature'])).toBe(revised.changeSetId)
    expect(seedPage.pageId).toBeTruthy()
  })
})

describe('per-branch search caches', () => {
  it('keeps (branch, head) caches separate and keeps the legacy default path', async () => {
    const { h, ctx, repoId, localPath, view, seeded, seedPage } = await setup()
    const mainCache = searchCachePath(localPath, 'main', view.branch)
    expect(mainCache).toBe(join(cacheDirFor(localPath), 'search.sqlite'))

    const alternate = await executeWikiCommit(ctx, {
      idempotencyKey: 'alternate-seed',
      branch: 'alternate',
      createBranch: true,
      operations: [{ op: 'revise', pageId: seedPage.pageId, baseRevision: seedPage.revision, body: 'BETA alternate content.\n' }],
    })

    const mainHit = await h.search.search(repoId, { query: 'ALPHA' })
    expect(mainHit.branch).toBe('main')
    expect(mainHit.items.map(item => item.pageId)).toEqual([seedPage.pageId])
    expect(existsSync(mainCache)).toBe(true)

    const altCache = searchCachePath(localPath, 'alternate', view.branch)
    expect(altCache).not.toBe(mainCache)
    expect(altCache).toContain('branches')
    // A non-checked-out commit refreshes only that branch's derived cache.
    expect(existsSync(altCache)).toBe(true)

    const altHit = await h.search.search(repoId, { query: 'BETA', branch: 'alternate' })
    expect(altHit.branch).toBe('alternate')
    expect(altHit.head).toBe(alternate.changeSetId)
    expect(altHit.items.map(item => item.pageId)).toEqual([seedPage.pageId])
    expect(altHit.items[0]?.revision).toBe(alternate.pages[0]?.revision)
    expect(existsSync(altCache)).toBe(true)

    expect((await h.search.search(repoId, { query: 'BETA' })).items).toEqual([])
    expect((await h.search.search(repoId, { query: 'ALPHA', branch: 'alternate' })).items).toEqual([])

    // Warm caches stay fresh and do not rebuild back and forth.
    expect((await h.search.search(repoId, { query: 'ALPHA' })).index.status).toBe('fresh')
    expect((await h.search.search(repoId, { query: 'BETA', branch: 'alternate' })).index.status).toBe('fresh')

    // Deleting one branch's cache only rebuilds that branch.
    await rm(dirname(altCache), { recursive: true, force: true })
    const rebuilt = await h.search.search(repoId, { query: 'BETA', branch: 'alternate' })
    expect(rebuilt.index.status).toBe('rebuilt')
    expect((await h.search.search(repoId, { query: 'ALPHA' })).index.status).toBe('fresh')
    expect(await git(localPath, ['rev-parse', 'refs/heads/main'])).toBe(seeded.changeSetId)
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')
  })
})

describe('branch validation and discovery', () => {
  it('reports available branches for missing branches, rejects revisions and invalid names, and includes details on RPC errors', async () => {
    const { h, ctx, repoId, seeded } = await setup()
    await executeWikiCommit(ctx, {
      idempotencyKey: 'extra-branch',
      branch: 'feature/x',
      createBranch: true,
      operations: [createOp('wiki/extra.md', 'Extra', 'extra\n')],
    })

    const missing = await h.wiki.listPages(repoId, false, 'no-such-branch').catch(error => error) as { code: string; message: string; details: Record<string, unknown> }
    expect(missing.code).toBe('WIKI_BRANCH_NOT_FOUND')
    expect(missing.message).toContain('no-such-branch')
    expect(missing.message).toContain('feature/x')
    expect(missing.message).toContain('main')
    expect(missing.details['availableBranches']).toEqual(['feature/x', 'main'])
    expect(missing.details['defaultBranch']).toBe('main')

    const lintMissing = await h.wiki.lint(repoId, 'nope').catch(error => error) as { code: string; details: Record<string, unknown> }
    expect(lintMissing.code).toBe('WIKI_BRANCH_NOT_FOUND')
    expect(lintMissing.details['availableBranches']).toEqual(['feature/x', 'main'])

    for (const bad of ['main~1', 'HEAD', 'refs/heads/main', 'bad name', '-bad', 'main..next', '']) {
      await expect(h.wiki.listPages(repoId, false, bad)).rejects.toMatchObject({ code: 'WIKI_INVALID_INPUT' })
    }
    await expect(h.search.search(repoId, { query: 'ALPHA', branch: 'HEAD~1' })).rejects.toMatchObject({ code: 'WIKI_INVALID_INPUT' })
    await expect(h.wiki.read(repoId, { ref: seeded.pages[0]!.pageId, branch: seeded.changeSetId }))
      .rejects.toMatchObject({ code: 'WIKI_BRANCH_NOT_FOUND' })
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'bad-branch-commit',
      branch: 'main~1',
      operations: [createOp('wiki/bad-branch.md', 'Bad', 'bad\n')],
    })).rejects.toMatchObject({ code: 'WIKI_INVALID_INPUT' })

    const service = new VicissitudePlumeService(h.ctx, { stateDir: h.stateDir })
    await service.store.ready
    const remoteError = await service.browse({ repoId, branch: 'missing-rpc' }).catch(error => error) as { code: string; details: Record<string, unknown> }
    expect(remoteError.code).toBe('vicissitudePlume/WIKI_BRANCH_NOT_FOUND')
    expect(remoteError.details['availableBranches']).toEqual(['feature/x', 'main'])
  })
})

describe('createBranch', () => {
  it('creates a missing branch from the default HEAD, replays idempotently, and rejects missing/duplicate/bad creations', async () => {
    const { h, ctx, repoId, localPath, seeded } = await setup()
    const headBefore = seeded.changeSetId

    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'missing-without-create',
      branch: 'new-topic',
      operations: [createOp('wiki/new-topic.md', 'New Topic', 'new\n')],
    })).rejects.toMatchObject({ code: 'WIKI_BRANCH_NOT_FOUND', details: { availableBranches: ['main'] } })
    expect(await git(localPath, ['rev-parse', 'refs/heads/main'])).toBe(headBefore)

    const required = await executeWikiCommit(ctx, {
      idempotencyKey: 'create-without-branch',
      createBranch: true,
      operations: [createOp('wiki/no-branch.md', 'No Branch', 'x\n')],
    }).catch(error => error) as { code: string; details: Record<string, unknown> }
    expect(required.code).toBe('WIKI_BRANCH_REQUIRED')
    expect(required.details['availableBranches']).toEqual(['main'])

    const createInput = {
      idempotencyKey: 'create-new-topic',
      branch: 'new-topic',
      createBranch: true,
      operations: [createOp('wiki/new-topic.md', 'New Topic', 'NEW TOPIC BODY.\n')],
    }
    const created = await executeWikiCommit(ctx, createInput)
    expect(created.branch).toBe('new-topic')
    expect(created.createdBranch).toBe(true)
    expect(created.parentChangeSetId).toBe(headBefore)
    expect(await git(localPath, ['rev-parse', 'refs/heads/new-topic'])).toBe(created.changeSetId)
    expect(await git(localPath, ['rev-parse', 'refs/heads/main'])).toBe(headBefore)
    expect(await git(localPath, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
    expect(existsSync(join(localPath, 'wiki', 'new-topic.md'))).toBe(false)
    expect(await git(localPath, ['ls-tree', '-r', '--name-only', 'new-topic'])).toContain('wiki/new-topic.md')

    const replay = await executeWikiCommit(ctx, createInput)
    expect(replay.replayed).toBe(true)
    expect(replay.changeSetId).toBe(created.changeSetId)
    expect(replay.branch).toBe('new-topic')
    expect(await git(localPath, ['rev-parse', 'refs/heads/new-topic'])).toBe(created.changeSetId)

    const duplicate = await executeWikiCommit(ctx, {
      idempotencyKey: 'create-existing-again',
      branch: 'new-topic',
      createBranch: true,
      operations: [createOp('wiki/again.md', 'Again', 'again\n')],
    }).catch(error => error) as { code: string; details: Record<string, unknown> }
    expect(duplicate.code).toBe('WIKI_BRANCH_EXISTS')
    expect(duplicate.details['availableBranches']).toEqual(['main', 'new-topic'])
    expect(await git(localPath, ['rev-parse', 'refs/heads/new-topic'])).toBe(created.changeSetId)

    const existingDefault = await executeWikiCommit(ctx, {
      idempotencyKey: 'create-default-again',
      branch: 'main',
      createBranch: true,
      operations: [createOp('wiki/default-again.md', 'Default Again', 'again\n')],
    }).catch(error => error) as { code: string }
    expect(existingDefault.code).toBe('WIKI_BRANCH_EXISTS')

    // A default branch that does not exist cannot be used as its own create source.
    await h.manager.updateRepository(repoId, { branch: 'ghost-default' })
    const ghost = await executeWikiCommit(ctx, {
      idempotencyKey: 'create-ghost-default',
      branch: 'ghost-default',
      createBranch: true,
      operations: [createOp('wiki/ghost.md', 'Ghost', 'ghost\n')],
    }).catch(error => error) as { code: string; message: string }
    expect(ghost.code).toBe('WIKI_BRANCH_NOT_FOUND')
    expect(ghost.message).toContain('ghost-default')
    expect(await h.manager.requireRecord(repoId).then(record => record.branch)).toBe('ghost-default')
    expect((await h.wiki.lint(repoId, 'new-topic') as { availableBranches: string[] }).availableBranches).toContain('new-topic')
  })
})

describe('branch CAS concurrency', () => {
  it('rejects concurrent moves of a non-checked-out branch and concurrent branch creation without overwriting', async () => {
    const { h, ctx, repoId, localPath } = await setup()
    const created = await executeWikiCommit(ctx, {
      idempotencyKey: 'cas-branch-seed',
      branch: 'feature',
      createBranch: true,
      operations: [createOp('wiki/cas-seed.md', 'CAS Seed', 'cas seed\n')],
    })
    const featureHead = created.changeSetId
    const mainHead = await git(localPath, ['rev-parse', 'HEAD'])

    let external = ''
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'cas-branch-loser',
      branch: 'feature',
      operations: [createOp('wiki/cas-loser.md', 'CAS Loser', 'loser\n')],
    }, undefined, {
      beforeUpdateRef: async () => {
        const tree = await git(localPath, ['rev-parse', featureHead + '^{tree}'])
        external = await git(localPath, ['commit-tree', tree, '-p', featureHead, '-m', 'external feature move'])
        await git(localPath, ['update-ref', 'refs/heads/feature', external, featureHead])
      },
    })).rejects.toMatchObject({ code: 'WIKI_REF_CONFLICT' })
    expect(external).toMatch(/^[0-9a-f]{40}$/)
    expect(await git(localPath, ['rev-parse', 'refs/heads/feature'])).toBe(external)
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(mainHead)
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')
    let record = await h.manager.requireRecord(repoId)
    expect(record.pendingReconcile).toBeNull()
    expect(record.recovery).toBeNull()

    const afterConflict = await executeWikiCommit(ctx, {
      idempotencyKey: 'cas-branch-winner',
      branch: 'feature',
      operations: [createOp('wiki/cas-winner.md', 'CAS Winner', 'winner\n')],
    })
    expect(afterConflict.parentChangeSetId).toBe(external)
    expect(afterConflict.changeSetId).not.toBe(external)

    const raceHead = await git(localPath, ['rev-parse', 'HEAD'])
    let racer = ''
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'cas-create-loser',
      branch: 'race-created',
      createBranch: true,
      operations: [createOp('wiki/race-loser.md', 'Race Loser', 'race loser\n')],
    }, undefined, {
      beforeUpdateRef: async () => {
        racer = raceHead
        await git(localPath, ['update-ref', 'refs/heads/race-created', raceHead])
      },
    })).rejects.toMatchObject({ code: 'WIKI_REF_CONFLICT' })
    expect(racer).toBe(raceHead)
    expect(await git(localPath, ['rev-parse', 'refs/heads/race-created'])).toBe(raceHead)
    record = await h.manager.requireRecord(repoId)
    expect(record.pendingReconcile).toBeNull()
  })
})

describe('per-branch sync state', () => {
  it('pushes the target branch, keeps pending/diverged state per branch, and retries one branch', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const bare = await createBareRemote(h.root)
    const url = pathToFileURL(bare).href
    const view = await h.manager.addRepository({ name: 'Remote Wiki', location: url, autoPush: true })
    const repoId = view.repoId
    const localPath = view.localPath
    const ctx = { manager: h.manager, search: h.search, repoId, sessionId: 'session-branch-sync' }

    const first = await executeWikiCommit(ctx, {
      idempotencyKey: 'remote-main-1',
      operations: [createOp('wiki/main-one.md', 'Main One', 'main one\n')],
    })
    expect(first.sync.state).toBe('synced')
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(first.changeSetId)

    const feature = await executeWikiCommit(ctx, {
      idempotencyKey: 'remote-feature-1',
      branch: 'feature',
      createBranch: true,
      operations: [createOp('wiki/feature-one.md', 'Feature One', 'feature one\n')],
    })
    expect(feature.sync.state).toBe('synced')
    expect(await git(bare, ['rev-parse', 'refs/heads/feature'])).toBe(feature.changeSetId)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(first.changeSetId)
    let record = await h.manager.requireRecord(repoId)
    expect(record.sync.state).toBe('synced')
    expect(syncForBranch(record, 'feature').state).toBe('synced')

    // Fetch still works while pushes are rejected: the local commit stays pending on this branch only.
    const hook = join(bare, 'hooks', 'pre-receive')
    await writeFile(hook, '#!/bin/sh\necho "push rejected by test hook" >&2\nexit 1\n')
    await chmod(hook, 0o755)
    const featureTwo = await executeWikiCommit(ctx, {
      idempotencyKey: 'remote-feature-2',
      branch: 'feature',
      operations: [createOp('wiki/feature-two.md', 'Feature Two', 'feature two\n')],
    })
    expect(featureTwo.sync.state).toBe('pending')
    expect(featureTwo.sync.lastError).toBeTruthy()
    record = await h.manager.requireRecord(repoId)
    expect(record.sync.state).toBe('synced')
    expect(record.branchSync['feature']?.state).toBe('pending')
    expect(record.branchSync['feature']?.commitsAhead).toBe(1)
    expect(record.branchSync['feature']?.lastError).toBeTruthy()
    expect(await git(bare, ['rev-parse', 'refs/heads/feature'])).toBe(feature.changeSetId)
    expect(await git(localPath, ['rev-parse', 'refs/heads/feature'])).toBe(featureTwo.changeSetId)
    await rm(hook, { force: true })

    // A failed fetch refuses the commit and keeps the local-ahead pending state and commits.
    await git(localPath, ['remote', 'set-url', 'origin', pathToFileURL(join(h.root, 'missing-remote.git')).href])
    const featureHead = await git(localPath, ['rev-parse', 'refs/heads/feature'])
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'remote-feature-3',
      branch: 'feature',
      operations: [createOp('wiki/feature-three.md', 'Feature Three', 'feature three\n')],
    })).rejects.toMatchObject({ code: 'WIKI_GIT_FAILED', message: expect.stringContaining('nothing was committed or overwritten') })
    expect(await git(localPath, ['rev-parse', 'refs/heads/feature'])).toBe(featureHead)
    record = await h.manager.requireRecord(repoId)
    expect(record.branchSync['feature']).toMatchObject({ state: 'pending', commitsAhead: 1, lastErrorCode: 'WIKI_GIT_FAILED' })
    const featurePendingError = record.branchSync['feature']?.lastError
    expect(featurePendingError).toContain('remote update check failed')

    await git(localPath, ['remote', 'set-url', 'origin', url])
    const mainTwo = await executeWikiCommit(ctx, {
      idempotencyKey: 'remote-main-2',
      operations: [createOp('wiki/main-two.md', 'Main Two', 'main two\n')],
    })
    expect(mainTwo.sync.state).toBe('synced')
    record = await h.manager.requireRecord(repoId)
    expect(record.sync.state).toBe('synced')
    expect(record.branchSync['feature']).toMatchObject({ state: 'pending', commitsAhead: 1, lastError: featurePendingError })
    expect(await git(bare, ['rev-parse', 'refs/heads/feature'])).toBe(feature.changeSetId)

    const viewBefore = await h.manager.view(record)
    expect(viewBefore.branchSync['feature']?.state).toBe('pending')
    const retried = await h.manager.retrySync(repoId, 'feature')
    expect(retried.branchSync['feature']?.state).toBe('synced')
    expect(retried.sync.state).toBe('synced')
    expect(await git(bare, ['rev-parse', 'refs/heads/feature'])).toBe(featureTwo.changeSetId)
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(mainTwo.changeSetId)

    await expect(h.manager.retrySync(repoId, 'missing-branch')).rejects.toMatchObject({
      code: 'WIKI_BRANCH_NOT_FOUND', message: expect.stringContaining('feature'),
    })

    // Diverged state is isolated to one branch: a local unpushed commit plus a foreign remote commit on that branch.
    const side = await executeWikiCommit(ctx, {
      idempotencyKey: 'remote-side-1',
      branch: 'side',
      createBranch: true,
      operations: [createOp('wiki/side-one.md', 'Side One', 'side one\n')],
    })
    expect(side.sync.state).toBe('synced')
    await h.manager.updateRepository(repoId, { autoPush: false })
    const sideLocal = await executeWikiCommit(ctx, {
      idempotencyKey: 'remote-side-2',
      branch: 'side',
      operations: [createOp('wiki/side-two.md', 'Side Two', 'side two\n')],
    })
    expect(sideLocal.sync.state).toBe('pending')
    expect(sideLocal.sync.commitsAhead).toBe(1)
    const clone = join(h.root, 'other-clone')
    await git(h.root, ['clone', bare, clone])
    await git(clone, ['checkout', '-q', 'side'])
    await writeFile(join(clone, 'foreign.txt'), 'foreign work\n')
    const foreign = await commitAll(clone, 'foreign side commit')
    await git(clone, ['push', 'origin', 'HEAD:refs/heads/side'])

    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'remote-side-3',
      branch: 'side',
      operations: [createOp('wiki/side-three.md', 'Side Three', 'side three\n')],
    })).rejects.toMatchObject({ code: 'WIKI_REMOTE_DIVERGED', message: expect.stringContaining('nothing was committed or overwritten') })
    expect(await git(bare, ['rev-parse', 'refs/heads/side'])).toBe(foreign)
    expect(await git(localPath, ['rev-parse', 'refs/heads/side'])).toBe(sideLocal.changeSetId)
    expect(await git(localPath, ['rev-parse', 'refs/heads/side^'])).toBe(side.changeSetId)
    expect(await git(localPath, ['rev-parse', 'refs/heads/main'])).toBe(mainTwo.changeSetId)
    expect(await git(localPath, ['symbolic-ref', '--short', 'HEAD'])).toBe('main')
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')
    record = await h.manager.requireRecord(repoId)
    expect(record.sync.state).toBe('synced')
    expect(record.branchSync['feature']?.state).toBe('synced')
    expect(record.branchSync['side']).toMatchObject({ state: 'diverged', lastErrorCode: 'WIKI_REMOTE_DIVERGED', commitsAhead: 1 })
    expect(record.branchSync['side']?.lastError).toContain('automatic merge, rebase, and force-push are disabled')
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(mainTwo.changeSetId)
    expect(side.createdBranch).toBe(true)
  })
})

describe('default branch and persisted branch state compatibility', () => {
  it('uses a configured non-main default branch when branch is omitted and creates new branches from it', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const view = await h.manager.addRepository({ name: 'Trunk Wiki', location: join(h.root, 'trunk-wiki'), branch: 'trunk' })
    expect(view.branch).toBe('trunk')
    const ctx = { manager: h.manager, search: h.search, repoId: view.repoId, sessionId: 'session-trunk' }
    const seeded = await executeWikiCommit(ctx, {
      idempotencyKey: 'trunk-seed',
      operations: [createOp('wiki/trunk.md', 'Trunk', 'TRUNK DEFAULT BODY.\n')],
    })
    expect(seeded.branch).toBe('trunk')
    expect(seeded.createdBranch).toBe(false)
    const searched = await h.search.search(view.repoId, { query: 'TRUNK' })
    expect(searched.branch).toBe('trunk')
    expect(searched.head).toBe(seeded.changeSetId)
    const lint = await h.wiki.lint(view.repoId) as { branch: string; availableBranches: string[] }
    expect(lint.branch).toBe('trunk')
    expect(lint.availableBranches).toEqual(['trunk'])
    const feature = await executeWikiCommit(ctx, {
      idempotencyKey: 'trunk-feature',
      branch: 'feature',
      createBranch: true,
      operations: [createOp('wiki/feature.md', 'Feature', 'feature\n')],
    })
    expect(feature.parentChangeSetId).toBe(seeded.changeSetId)
    expect(await git(view.localPath, ['rev-parse', 'refs/heads/feature'])).toBe(feature.changeSetId)
    expect(await git(view.localPath, ['rev-parse', 'refs/heads/trunk'])).toBe(seeded.changeSetId)
  })

  it('loads legacy records without branchSync and moves per-branch sync when the default branch changes', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const view = await h.manager.addRepository({ name: 'State Wiki', location: join(h.root, 'state-wiki') })
    const repoId = view.repoId
    const original = await h.manager.requireRecord(repoId)
    const legacy = { ...original } as Record<string, unknown>
    delete legacy['branchSync']
    await writeFile(join(h.stateDir, 'repositories.json'), JSON.stringify({ version: 1, repositories: [legacy] }), 'utf8')
    const reloaded = new StateStore(h.stateDir)
    await reloaded.ready
    const loaded = (await reloaded.read()).repositories[0]!
    expect(loaded.branch).toBe('main')
    expect(loaded.branchSync).toEqual({})
    expect(loaded.sync).toEqual(original.sync)

    const synced: SyncState = { state: 'synced', lastError: null, lastErrorCode: null, lastAttemptAt: '2026-12-23T00:00:00.000Z', commitsAhead: 0 }
    const pending: SyncState = { state: 'pending', lastError: 'push waiting', lastErrorCode: 'WIKI_GIT_FAILED', lastAttemptAt: '2026-12-23T00:01:00.000Z', commitsAhead: 1 }
    await h.store.mutate((draft) => {
      const current = draft.repositories.find(repo => repo.repoId === repoId)!
      draft.repositories[draft.repositories.indexOf(current)] = { ...current, sync: synced, branchSync: { feature: pending } }
    })
    await h.manager.updateRepository(repoId, { branch: 'feature' })
    const migrated = await h.manager.requireRecord(repoId)
    expect(migrated.branch).toBe('feature')
    expect(migrated.legacyFingerprintBranch).toBe('main')
    expect(migrated.sync).toEqual(pending)
    expect(migrated.branchSync['main']).toEqual(synced)
    expect(migrated.branchSync['feature']).toBeUndefined()

    await h.manager.updateRepository(repoId, { branch: 'main' })
    const restored = await h.manager.requireRecord(repoId)
    expect(restored.branch).toBe('main')
    expect(restored.legacyFingerprintBranch).toBe('main')
    expect(restored.sync).toEqual(synced)
    expect(restored.branchSync['feature']).toEqual(pending)
    expect(restored.branchSync['main']).toBeUndefined()
  })
})

describe('branch-scoped idempotency after default branch changes', () => {
  it('never replays a main commit for the same key after the default branch switches to feature, but explicit branch retries still replay', async () => {
    const { h, ctx, repoId, localPath } = await setup()
    const mainOperations = [createOp('wiki/main-key.md', 'Main Key', 'main key body.\n')]
    const featureOperations = [createOp('wiki/feature-key.md', 'Feature Key', 'feature key body.\n')]
    const mainCommit = await executeWikiCommit(ctx, { idempotencyKey: 'shared-key', operations: mainOperations })
    const featureCommit = await executeWikiCommit(ctx, {
      idempotencyKey: 'feature-create', branch: 'feature', createBranch: true, operations: featureOperations,
    })
    await h.manager.updateRepository(repoId, { branch: 'feature' })

    const mainBefore = await git(localPath, ['rev-parse', 'refs/heads/main'])
    const featureBefore = await git(localPath, ['rev-parse', 'refs/heads/feature'])
    const cross = await executeWikiCommit(ctx, { idempotencyKey: 'shared-key', operations: mainOperations }).catch(error => error) as { code: string }
    expect(cross.code).toBe('WIKI_IDEMPOTENCY_MISMATCH')
    expect(await git(localPath, ['rev-parse', 'refs/heads/main'])).toBe(mainBefore)
    expect(await git(localPath, ['rev-parse', 'refs/heads/feature'])).toBe(featureBefore)

    const explicitMain = await executeWikiCommit(ctx, { idempotencyKey: 'shared-key', branch: 'main', operations: mainOperations })
    expect(explicitMain.replayed).toBe(true)
    expect(explicitMain.changeSetId).toBe(mainCommit.changeSetId)
    expect(explicitMain.branch).toBe('main')

    // A feature commit made while feature was non-default keeps replaying once
    // feature becomes the default branch (the old code mismatched here).
    const featureReplay = await executeWikiCommit(ctx, { idempotencyKey: 'feature-create', operations: featureOperations })
    expect(featureReplay.replayed).toBe(true)
    expect(featureReplay.changeSetId).toBe(featureCommit.changeSetId)
    expect(featureReplay.branch).toBe('feature')
  })

  it('accepts legacy pre-multibranch fingerprints with normalized notes only on the frozen legacy branch', async () => {
    const { h, ctx, repoId, localPath, seeded } = await setup()
    const rawNote = '  hello\n\tworld  '
    const normalizedNote = normalizeCommitNote(rawNote)
    expect(normalizedNote).toBe('hello world')
    const operations = [createOp('wiki/legacy-note.md', 'Legacy Note', 'LEGACY NOTE BODY.\n')]
    const legacyFingerprint = legacyRequestFingerprint(operations, normalizedNote)
    expect(legacyFingerprint).not.toBe(branchRequestFingerprint(operations, normalizedNote, 'main'))

    const legacyCommit = await createLegacyCommit({
      localPath, branch: 'main', parentHead: seeded.changeSetId, key: 'legacy-note-key', fingerprint: legacyFingerprint,
      note: normalizedNote, sessionId: 'session-branch', path: 'wiki/legacy-note.md', title: 'Legacy Note', body: 'LEGACY NOTE BODY.\n',
    })

    // Retry with the raw unnormalized note before the default changes: the
    // legacy formula must use the normalized note.
    const replayBefore = await executeWikiCommit(ctx, { idempotencyKey: 'legacy-note-key', note: rawNote, operations })
    expect(replayBefore.replayed).toBe(true)
    expect(replayBefore.changeSetId).toBe(legacyCommit)

    await executeWikiCommit(ctx, {
      idempotencyKey: 'legacy-feature', branch: 'feature', createBranch: true,
      operations: [createOp('wiki/legacy-feature.md', 'Legacy Feature', 'legacy feature\n')],
    })
    await h.manager.updateRepository(repoId, { branch: 'feature' })

    // An old caller never sent branch. After the default moves to feature, a
    // legacy no-branch retry still resolves to the frozen legacy branch (main)
    // so retry behavior before/after the default change stays the same.
    const legacyAfterDefaultChange = await executeWikiCommit(ctx, { idempotencyKey: 'legacy-note-key', note: rawNote, operations })
    expect(legacyAfterDefaultChange.replayed).toBe(true)
    expect(legacyAfterDefaultChange.changeSetId).toBe(legacyCommit)
    expect(legacyAfterDefaultChange.branch).toBe('main')
    const replayAfter = await executeWikiCommit(ctx, { idempotencyKey: 'legacy-note-key', branch: 'main', note: rawNote, operations })
    expect(replayAfter.replayed).toBe(true)
    expect(replayAfter.changeSetId).toBe(legacyCommit)
    // A new-style main commit (branch fingerprint + Target-Branch trailer) must
    // not replay across branches after the same default change.
    const newMainOperations = [createOp('wiki/new-main.md', 'New Main', 'new main\n')]
    const newMain = await executeWikiCommit(ctx, { idempotencyKey: 'new-main-key', branch: 'main', operations: newMainOperations })
    expect(newMain.replayed).toBe(false)
    const newMainHead = await git(localPath, ['rev-parse', 'refs/heads/main'])
    await git(localPath, ['branch', 'feature2', newMainHead])
    await h.manager.updateRepository(repoId, { branch: 'feature2' })
    await expect(executeWikiCommit(ctx, { idempotencyKey: 'new-main-key', operations: newMainOperations }))
      .rejects.toMatchObject({ code: 'WIKI_IDEMPOTENCY_MISMATCH' })
  })

  it('normalizes notes for new branch fingerprints and writes the Target-Branch trailer', async () => {
    const { h, ctx, repoId, localPath } = await setup()
    const rawNote = '  new\n\tnote  '
    const normalizedNote = normalizeCommitNote(rawNote)
    const operations = [createOp('wiki/note-normalized.md', 'Note Normalized', 'note body\n')]
    const committed = await executeWikiCommit(ctx, { idempotencyKey: 'new-note', note: rawNote, operations })
    expect(committed.replayed).toBe(false)
    const message = await git(localPath, ['log', '-1', '--format=%B'])
    expect(message).toContain('Request-Fingerprint: ' + branchRequestFingerprint(operations, normalizedNote, 'main'))
    expect(message).toContain('Target-Branch: main')
    expect(message).toContain('new note')
    expect(message).not.toContain('new\n\tnote')
    const replay = await executeWikiCommit(ctx, { idempotencyKey: 'new-note', note: rawNote, operations })
    expect(replay.replayed).toBe(true)
    expect(replay.changeSetId).toBe(committed.changeSetId)
    expect(repoId).toBeTruthy()
    expect(h).toBeTruthy()
  })

  it('emits a change event with repo and branch after a successful wiki_commit tool call', async () => {
    const { h, repoId } = await setup()
    const service = new VicissitudePlumeService(h.ctx, { stateDir: h.stateDir })
    await service.store.ready
    const events: Record<string, unknown>[] = []
    ;(h.ctx as unknown as { on(event: string, listener: (payload: Record<string, unknown>) => void): unknown })
      .on('vicissitude-plume/change', payload => { events.push(payload) })
    await service.setSessionRepo({ sessionId: 'event-session', repoId })
    const result = await service.toolCommit('event-session', false, {
      idempotencyKey: 'event-branch-commit', branch: 'event-branch', createBranch: true,
      operations: [createOp('wiki/event.md', 'Event', 'event\n')],
    }, new AbortController().signal)
    expect(result.branch).toBe('event-branch')
    const changed = events.find(event => event['action'] === 'tool-commit')
    expect(changed).toMatchObject({ repoId, branch: 'event-branch', createdBranch: true, replayed: false, changeSetId: result.changeSetId })
  })
})
