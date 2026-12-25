import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { onTestFinished } from 'vitest'
import { describe, expect, it } from 'vitest'
import { createHarness, commitAll, createBareRemote, git, withoutGitIdentity } from './helpers.ts'
import { StateStore } from '../src/state.ts'
import { executeWikiCommit } from '../src/wiki/commit.ts'
import { isDivergedPushFailure } from '../src/repo/manager.ts'
import { redactLocation } from '../src/repo/git.ts'

describe('repository initialization and credentials (AC-01, AC-02)', () => {
  it('initializes an empty local directory with the minimal Wiki structure and first commit', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const local = join(h.root, 'local-wiki')
    const view = await h.manager.addRepository({ name: 'Personal', location: local })
    expect(view.kind).toBe('local')
    expect(view.initialized).toBe(true)
    expect(view.ready).toBe(true)
    expect(view.status).toBe('ready')
    expect(view.branch).toBe('main')
    expect(view.dirty).toBe(false)
    const marker = JSON.parse(await readFile(join(local, 'llm-wiki.json'), 'utf8')) as Record<string, unknown>
    expect(marker).toEqual({ format: 'llm-wiki', version: 1 })
    expect(await readFile(join(local, '.gitignore'), 'utf8')).toContain('.cache/')
    const index = await readFile(join(local, 'wiki', 'index.md'), 'utf8')
    expect(index).toContain('pageId:')
    expect(index).toContain('kind: "index"')
    expect(await git(local, ['rev-list', '--count', 'HEAD'])).toBe('1')
    expect(await git(local, ['ls-tree', '-r', '--name-only', 'HEAD'])).toContain('llm-wiki.json')
    // A second registration attaches to the existing valid Wiki without a new commit.
    const h2 = await createHarness()
    onTestFinished(h2.cleanup)
    const attached = await h2.manager.addRepository({ name: 'Attached', location: local })
    expect(attached.ready).toBe(true)
    expect(attached.branch).toBe('main')
    expect(await git(local, ['rev-list', '--count', 'HEAD'])).toBe('1')
  })

  it('rejects a non-empty ordinary directory and a non-empty ordinary Git repository without changing them', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const plain = join(h.root, 'plain')
    await (await import('node:fs/promises')).mkdir(plain, { recursive: true })
    await writeFile(join(plain, 'README.md'), 'not a wiki\n')
    await expect(h.manager.addRepository({ name: 'Plain', location: plain })).rejects.toMatchObject({ code: 'WIKI_REPO_NOT_COMPATIBLE' })
    expect(await readdir(plain)).toEqual(['README.md'])
    const ordinary = join(h.root, 'ordinary')
    await (await import('node:fs/promises')).mkdir(ordinary, { recursive: true })
    await git(ordinary, ['init', '-b', 'main'])
    await writeFile(join(ordinary, 'README.md'), 'ordinary git repo\n')
    const before = await commitAll(ordinary, 'initial ordinary commit')
    await expect(h.manager.addRepository({ name: 'Ordinary', location: ordinary })).rejects.toMatchObject({ code: 'WIKI_REPO_NOT_COMPATIBLE' })
    expect(await git(ordinary, ['rev-parse', 'HEAD'])).toBe(before)
    expect(await git(ordinary, ['status', '--porcelain'])).toBe('')
    await expect(stat(join(ordinary, 'llm-wiki.json'))).rejects.toThrow()
    expect((await h.store.read()).repositories).toHaveLength(0)
  })

  it('initializes an empty remote, pushes the initial commit, and later attaches to the valid remote', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const bare = await createBareRemote(h.root)
    const url = pathToFileURL(bare).href
    const view = await h.manager.addRepository({ name: 'Remote', location: url, autoPush: true })
    expect(view.kind).toBe('remote')
    expect(view.ready).toBe(true)
    expect(view.status).toBe('ready')
    expect(view.commitsAhead).toBe(0)
    expect(await git(bare, ['rev-parse', '--verify', 'refs/heads/main'])).toMatch(/^[0-9a-f]{40}$/)
    expect(await git(bare, ['show', 'main:llm-wiki.json'])).toContain('"format": "llm-wiki"')
    const h2 = await createHarness()
    onTestFinished(h2.cleanup)
    const attached = await h2.manager.addRepository({ name: 'Existing remote', location: url })
    expect(attached.ready).toBe(true)
    expect(attached.status).toBe('ready')
    expect(await git(attached.localPath, ['rev-list', '--count', 'HEAD'])).toBe('1')
  })

  it('rejects a non-empty remote that is not an LLM Wiki and leaves the remote unchanged', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const bare = await createBareRemote(h.root, 'ordinary-remote.git')
    const work = join(h.root, 'ordinary-work')
    await git(h.root, ['clone', bare, work])
    await writeFile(join(work, 'README.md'), 'hello\n')
    const pushed = await commitAll(work, 'initial')
    await git(work, ['push', 'origin', 'HEAD:refs/heads/main'])
    await expect(h.manager.addRepository({ name: 'Bad remote', location: pathToFileURL(bare).href }))
      .rejects.toMatchObject({ code: 'WIKI_REPO_NOT_COMPATIBLE' })
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(pushed)
    expect(await git(bare, ['rev-list', '--count', 'refs/heads/main'])).toBe('1')
    expect((await h.store.read()).repositories).toHaveLength(0)
  })

  it('initializes an empty remote when stateDir is nested inside another Git worktree', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    // h.stateDir is inside h.root. Making h.root an unrelated Git repository
    // with its own origin catches the old upward `rev-parse --git-dir` discovery.
    const outer = h.root
    const originRoot = await mkdtemp(join(tmpdir(), 'vp-nested-origin-'))
    onTestFinished(() => rm(originRoot, { recursive: true, force: true }))
    const outerOrigin = await createBareRemote(originRoot, 'origin.git')
    const seed = join(originRoot, 'seed')
    await git(originRoot, ['clone', outerOrigin, seed])
    await writeFile(join(seed, 'README.md'), 'outer repo content\n')
    await commitAll(seed, 'outer repo commit')
    await git(seed, ['push', 'origin', 'HEAD:refs/heads/main'])
    await git(outer, ['init', '-b', 'main'])
    await git(outer, ['remote', 'add', 'origin', pathToFileURL(outerOrigin).href])

    const targetRoot = await mkdtemp(join(tmpdir(), 'vp-nested-target-'))
    onTestFinished(() => rm(targetRoot, { recursive: true, force: true }))
    const target = await createBareRemote(targetRoot, 'wiki.git')
    const url = pathToFileURL(target).href
    const credential = await h.credentials.create({ name: 'HTTPS token', type: 'https', username: 'alice' })
    await h.credentials.setSecret(credential.credentialId, 'not-a-real-token')
    const connection = await h.manager.testConnection({ location: url, credentialRef: credential.credentialId })
    expect(connection).toMatchObject({ ok: true })
    expect(connection.message).toContain('0 refs')

    const view = await h.manager.addRepository({
      name: 'Nested wiki', location: url, credentialRef: credential.credentialId, autoPush: true,
    })
    expect(view.initialized).toBe(true)
    expect(view.ready).toBe(true)
    expect(view.status).toBe('ready')
    expect((await h.store.read()).repositories.map(repo => repo.repoId)).toEqual([view.repoId])
    expect(await git(target, ['rev-parse', '--verify', 'refs/heads/main'])).toBe(view.head)
    const top = await realpath(await git(view.localPath, ['rev-parse', '--show-toplevel']))
    const local = await realpath(view.localPath)
    const comparable = (value: string): string => process.platform === 'win32' ? value.toLowerCase() : value
    expect(comparable(top)).toBe(comparable(local))
    expect(await git(outer, ['remote', 'get-url', 'origin'])).toBe(pathToFileURL(outerOrigin).href)
    await expect(git(outer, ['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main'])).rejects.toThrow()
  })

  it('initializes an empty local Wiki nested inside another Git worktree without touching the parent', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    await git(h.root, ['init', '-b', 'main'])
    await writeFile(join(h.root, 'README.md'), 'outer repo content\n')
    const parentHead = await commitAll(h.root, 'outer repo commit')
    const nested = join(h.root, 'nested-wiki')
    await mkdir(nested)
    const view = await h.manager.addRepository({ name: 'Nested local wiki', location: nested })
    expect(view.ready).toBe(true)
    expect(view.branch).toBe('main')
    expect(await readFile(join(nested, 'llm-wiki.json'), 'utf8')).toContain('llm-wiki')
    const top = await realpath(await git(nested, ['rev-parse', '--show-toplevel']))
    const local = await realpath(nested)
    const comparable = (value: string): string => process.platform === 'win32' ? value.toLowerCase() : value
    expect(comparable(top)).toBe(comparable(local))
    expect(await git(h.root, ['rev-parse', 'HEAD'])).toBe(parentHead)
  })

  it('keeps the repository when the first automatic push is rejected and marks sync pending', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const bare = await createBareRemote(h.root, 'denied.git')
    const hook = join(bare, 'hooks', 'pre-receive')
    await writeFile(hook, '#!/bin/sh\necho "authentication failed" >&2\nexit 1\n')
    await chmod(hook, 0o755)
    const view = await h.manager.addRepository({ name: 'Denied push', location: pathToFileURL(bare).href, autoPush: true })
    expect(view.initialized).toBe(true)
    expect(view.ready).toBe(true)
    expect(view.status).toBe('needs-auth')
    const record = await h.manager.requireRecord(view.repoId)
    expect(record.sync.state).toBe('pending')
    expect(record.sync.lastErrorCode).toBe('WIKI_AUTH_FAILED')
    expect(record.sync.lastError).toContain('push failed')
    expect(await git(record.localPath, ['rev-parse', '--verify', 'HEAD'])).toMatch(/^[0-9a-f]{40}$/)
    expect((await h.store.read()).repositories).toHaveLength(1)
    expect(await git(bare, ['for-each-ref', '--format=%(refname)'])).toBe('')
  })

  it('supports shared and independent credential references without writing secrets to disk', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const shared = await h.credentials.create({ name: 'Shared HTTPS', type: 'https', username: 'alice' })
    await h.credentials.setSecret(shared.credentialId, 'super-secret-token')
    const independent = await h.credentials.create({ name: 'Independent SSH', type: 'ssh' })
    const v1 = await h.manager.addRepository({ name: 'One', location: join(h.root, 'one'), credentialRef: shared.credentialId })
    const v2 = await h.manager.addRepository({ name: 'Two', location: join(h.root, 'two'), credentialRef: independent.credentialId })
    const views = await h.credentials.listViews()
    expect(views.find(view => view.credentialId === shared.credentialId)?.secretSet).toBe(true)
    expect(views.find(view => view.credentialId === shared.credentialId)?.username).toBe('alice')
    expect(views.find(view => view.credentialId === independent.credentialId)?.secretSet).toBe(false)
    const stateFiles = (await readdir(h.stateDir)).filter(file => file.endsWith('.json'))
    expect(stateFiles).toContain('repositories.json')
    expect(stateFiles).toContain('credentials.json')
    for (const file of stateFiles) {
      const text = await readFile(join(h.stateDir, file), 'utf8')
      expect(text).not.toContain('super-secret-token')
    }
    await expect(h.credentials.delete(shared.credentialId)).rejects.toMatchObject({ code: 'WIKI_CREDENTIAL_IN_USE' })
    await expect(h.manager.addRepository({ name: 'Bad ref', location: join(h.root, 'three'), credentialRef: 'cred_missing' }))
      .rejects.toMatchObject({ code: 'WIKI_CREDENTIAL_NOT_FOUND' })
    expect(v1.repoId).not.toBe(v2.repoId)
  })
})

describe('branch detection, tracked .gitignore and divergence classification (review low)', () => {
  it('auto-detects a remote default branch other than main (master) when no branch is given', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const bare = join(h.root, 'master-remote.git')
    await git(h.root, ['init', '--bare', '-b', 'master', bare])
    const work = join(h.root, 'master-work')
    await git(h.root, ['clone', bare, work])
    await writeFile(join(work, 'llm-wiki.json'), JSON.stringify({ format: 'llm-wiki', version: 1 }))
    await writeFile(join(work, '.gitignore'), '.cache/\n')
    await (await import('node:fs/promises')).mkdir(join(work, 'wiki'), { recursive: true })
    await writeFile(join(work, 'wiki', 'index.md'), ['---', 'pageId: "pg_master1"', 'title: "Index"', 'kind: "index"', 'aliases: []', 'status: "active"', 'sources: []', '---', 'Index body.', ''].join('\n'))
    const pushed = await commitAll(work, 'initial master wiki')
    await git(work, ['push', 'origin', 'HEAD:refs/heads/master'])
    const attached = await h.manager.addRepository({ name: 'Master remote', location: pathToFileURL(bare).href })
    expect(attached.branch).toBe('master')
    expect(attached.ready).toBe(true)
    expect(attached.currentBranch).toBe('master')
    expect(await git(bare, ['rev-parse', 'refs/heads/master'])).toBe(pushed)
  })

  it('adds .cache/ to tracked .gitignore when attaching an existing valid Wiki that lacks the rule', async () => {
    const h0 = await createHarness()
    onTestFinished(h0.cleanup)
    const local = join(h0.root, 'existing-wiki')
    await h0.manager.addRepository({ name: 'Existing', location: local })
    await (await import('node:fs/promises')).rm(join(local, '.gitignore'))
    await commitAll(local, 'remove gitignore to emulate an older wiki')
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const attached = await h.manager.addRepository({ name: 'Attached old wiki', location: local })
    expect(attached.ready).toBe(true)
    expect(await readFile(join(local, '.gitignore'), 'utf8')).toContain('.cache/')
    expect(await git(local, ['show', 'HEAD:.gitignore'])).toContain('.cache/')
    expect(await git(local, ['status', '--porcelain'])).toBe('')
  })

  it('classifies only genuine non-fast-forward rejections as divergence', () => {
    expect(isDivergedPushFailure('! [rejected] main -> main (non-fast-forward)')).toBe(true)
    expect(isDivergedPushFailure('! [rejected] main -> main (fetch first)')).toBe(true)
    expect(isDivergedPushFailure('Updates were rejected because the remote contains work that you do not have')).toBe(true)
    expect(isDivergedPushFailure('hint: Updates were rejected because the tip of your current branch is behind')).toBe(true)
    expect(isDivergedPushFailure('! [rejected] main -> main (pre-receive hook declined)')).toBe(false)
    expect(isDivergedPushFailure('! [remote rejected] main -> main (hook declined)')).toBe(false)
    expect(isDivergedPushFailure('error: failed to push some refs to origin')).toBe(false)
    expect(isDivergedPushFailure('fatal: Authentication failed for https://example.test/x.git')).toBe(false)
  })
})
  it('masks URL userinfo in redaction helpers and repository views', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    expect(redactLocation('https://alice:secret@example.test/wiki.git')).toBe('https://***@example.test/wiki.git')
    expect(redactLocation('https://alice@example.test/wiki.git')).toContain('***@')
    expect(redactLocation('git@example.test:owner/wiki.git')).toBe('***@example.test:owner/wiki.git')
    const now = new Date().toISOString()
    await h.store.mutate((draft) => {
      draft.repositories.push({
        repoId: 'repo_redact', name: 'Redacted', kind: 'remote',
        location: 'https://alice@example.test/wiki.git', localPath: join(h.root, 'missing-clone'),
        branch: 'main', credentialRef: null, autoPush: false, formatVersion: 1,
        legacyFingerprintBranch: 'main',
        createdAt: now, updatedAt: now, recovery: null, pendingReconcile: null,
        sync: { state: 'idle', lastError: null, lastErrorCode: null, lastAttemptAt: null, commitsAhead: 0 },
        branchSync: {},
        prompt: { text: 'Prompt for redaction test' },
      })
    })
    const views = await h.manager.listViews()
    expect(views[0]?.location).not.toContain('alice')
    expect(views[0]?.locationDisplay).not.toContain('alice')
    expect(views[0]?.locationDisplay).toContain('***@')
  })
describe('auto push, pending sync and diverged remote (AC-08)', () => {
  async function seed() {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const bare = await createBareRemote(h.root)
    const url = pathToFileURL(bare).href
    const view = await h.manager.addRepository({ name: 'Synced', location: url, autoPush: true })
    const ctx = { manager: h.manager, search: h.search, repoId: view.repoId, sessionId: 'session-sync' }
    return { h, bare, url, view, ctx }
  }

  it('refuses a broken remote before committing, keeps a local commit when push fails, and retries', async () => {
    const { h, bare, url, view, ctx } = await seed()
    const first = await executeWikiCommit(ctx, {
      idempotencyKey: 'first-create',
      operations: [{ op: 'create', tempKey: 'a', title: 'First', path: 'wiki/first.md', body: 'First body.\n' }],
    })
    expect(first.replayed).toBe(false)
    expect(first.sync.state).toBe('synced')
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(first.changeSetId)
    const local = await h.manager.requireRecord(view.repoId)
    const broken = pathToFileURL(join(h.root, 'missing.git')).href
    await git(local.localPath, ['remote', 'set-url', 'origin', broken])
    const brokenHead = await git(local.localPath, ['rev-parse', 'HEAD'])
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'second-create',
      operations: [{ op: 'create', tempKey: 'b', title: 'Second', path: 'wiki/second.md', body: 'Second body.\n' }],
    })).rejects.toMatchObject({ code: 'WIKI_GIT_FAILED', message: expect.stringContaining('nothing was committed or overwritten') })
    expect(await git(local.localPath, ['rev-parse', 'HEAD'])).toBe(brokenHead)
    expect(existsSync(join(local.localPath, 'wiki', 'second.md'))).toBe(false)
    const failedView = await h.manager.view(await h.manager.requireRecord(view.repoId))
    expect(failedView.sync.state).toBe('failed')
    expect(failedView.sync.lastErrorCode).toBe('WIKI_GIT_FAILED')
    expect(failedView.sync.lastError).toContain('remote update check failed')

    await git(local.localPath, ['remote', 'set-url', 'origin', url])
    // Fetch still works while pushes are rejected: the next commit is local and pending.
    const hook = join(bare, 'hooks', 'pre-receive')
    await writeFile(hook, '#!/bin/sh\necho "push rejected by test hook" >&2\nexit 1\n')
    await chmod(hook, 0o755)
    const second = await executeWikiCommit(ctx, {
      idempotencyKey: 'second-create',
      operations: [{ op: 'create', tempKey: 'b', title: 'Second', path: 'wiki/second.md', body: 'Second body.\n' }],
    })
    expect(second.changeSetId).not.toBe(first.changeSetId)
    expect(second.parentChangeSetId).toBe(first.changeSetId)
    expect(await git(local.localPath, ['rev-parse', 'HEAD'])).toBe(second.changeSetId)
    expect(second.sync.state).toBe('pending')
    expect(second.sync.lastError).not.toBeNull()
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(first.changeSetId)
    const pendingView = await h.manager.view(await h.manager.requireRecord(view.repoId))
    expect(pendingView.status).toBe('sync-pending')
    expect(pendingView.commitsAhead).toBeGreaterThan(0)
    await rm(hook, { force: true })
    const retried = await h.manager.retrySync(view.repoId)
    expect(retried.status).toBe('ready')
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(second.changeSetId)
  })

  it('fast-forwards a behind clone before committing and refuses a diverged remote without merging, rebasing or force pushing', async () => {
    const { h, bare, view, ctx } = await seed()
    const first = await executeWikiCommit(ctx, {
      idempotencyKey: 'div-init',
      operations: [{ op: 'create', tempKey: 'a', title: 'First', path: 'wiki/first.md', body: 'First body.\n' }],
    })
    const clone = join(h.root, 'other-clone')
    await git(h.root, ['clone', bare, clone])
    await writeFile(join(clone, 'other.txt'), 'foreign work\n')
    const foreign = await commitAll(clone, 'foreign commit')
    await git(clone, ['push', 'origin', 'HEAD:refs/heads/main'])
    const local = await h.manager.requireRecord(view.repoId)

    // A behind clone is fast-forwarded inside wiki_commit before the new child commit.
    const result = await executeWikiCommit(ctx, {
      idempotencyKey: 'ff-local',
      operations: [{ op: 'create', tempKey: 'b', title: 'After Fast Forward', path: 'wiki/after-ff.md', body: 'After fast-forward.\n' }],
    })
    expect(result.parentChangeSetId).toBe(foreign)
    expect(result.sync.state).toBe('synced')
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(result.changeSetId)
    expect(await git(local.localPath, ['rev-parse', 'HEAD^'])).toBe(foreign)
    expect(await git(local.localPath, ['status', '--porcelain'])).toBe('')
    expect(await readFile(join(local.localPath, 'other.txt'), 'utf8')).toBe('foreign work\n')

    // A local unpushed commit plus a new remote commit: true divergence.
    await h.manager.updateRepository(view.repoId, { autoPush: false })
    const localOnly = await executeWikiCommit(ctx, {
      idempotencyKey: 'div-local',
      operations: [{ op: 'create', tempKey: 'c', title: 'Local', path: 'wiki/local.md', body: 'Local body.\n' }],
    })
    expect(localOnly.sync.state).toBe('pending')
    expect(localOnly.sync.commitsAhead).toBe(1)
    const localHead = localOnly.changeSetId
    await git(clone, ['fetch', 'origin'])
    await git(clone, ['merge', '--ff-only', 'origin/main'])
    await writeFile(join(clone, 'foreign-two.txt'), 'more foreign work\n')
    const foreignTwo = await commitAll(clone, 'foreign commit two')
    await git(clone, ['push', 'origin', 'HEAD:refs/heads/main'])

    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'div-refused',
      operations: [{ op: 'create', tempKey: 'd', title: 'Local Two', path: 'wiki/local-two.md', body: 'Must not be written.\n' }],
    })).rejects.toMatchObject({ code: 'WIKI_REMOTE_DIVERGED', message: expect.stringContaining('nothing was committed or overwritten') })
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(foreignTwo)
    expect(await git(local.localPath, ['rev-parse', 'HEAD'])).toBe(localHead)
    expect(await git(local.localPath, ['status', '--porcelain'])).toBe('')
    expect(existsSync(join(local.localPath, 'wiki', 'local-two.md'))).toBe(false)
    expect(existsSync(join(local.localPath, 'foreign-two.txt'))).toBe(false)
    expect(await readFile(join(local.localPath, 'wiki', 'local.md'), 'utf8')).toContain('Local body.')
    const view2 = await h.manager.view(await h.manager.requireRecord(view.repoId))
    expect(view2.status).toBe('diverged')
    expect(view2.sync.lastErrorCode).toBe('WIKI_REMOTE_DIVERGED')
    expect(view2.sync.commitsAhead).toBe(1)
    const retried = await h.manager.retrySync(view.repoId)
    expect(retried.status).toBe('diverged')
    expect(await git(bare, ['rev-parse', 'refs/heads/main'])).toBe(foreignTwo)
    expect(await git(local.localPath, ['rev-parse', 'HEAD'])).toBe(localHead)
    expect(first.replayed).toBe(false)
  })
})

describe('Git commit identity follows repository configuration', () => {
  it('uses Git configured identity for the initial commit and ignores a legacy plugin identity file', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const legacy = join(h.stateDir, 'git-identity.json')
    const legacyText = JSON.stringify({ version: 1, identity: { name: 'Legacy Plugin', email: 'legacy@plugin.invalid' } })
    await writeFile(legacy, legacyText)
    const reloaded = new StateStore(h.stateDir)
    await reloaded.ready
    expect('identity' in (await reloaded.read())).toBe(false)
    expect('identity' in (await h.store.read())).toBe(false)
    const local = join(h.root, 'configured-wiki')
    const view = await h.manager.addRepository({ name: 'Configured Wiki', location: local })
    expect(view.ready).toBe(true)
    expect(await git(local, ['log', '-1', '--format=%an|%ae|%cn|%ce']))
      .toBe('Test User|test@example.com|Test User|test@example.com')
    await expect(git(local, ['config', '--local', '--get-regexp', '^user\\.'])).rejects.toThrow()
    expect(await readFile(legacy, 'utf8')).toBe(legacyText)
  })

  it('uses an existing repository local Git identity for initialization and .gitignore repair', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const local = join(h.root, 'local-identity-wiki')
    await mkdir(local)
    await git(local, ['init', '-b', 'main'])
    await git(local, ['config', 'user.name', 'Local Author'])
    await git(local, ['config', 'user.email', 'local@example.com'])
    const view = await h.manager.addRepository({ name: 'Local identity', location: local })
    expect(view.ready).toBe(true)
    expect(await git(local, ['log', '-1', '--format=%an|%ae|%cn|%ce']))
      .toBe('Local Author|local@example.com|Local Author|local@example.com')
    await rm(join(local, '.gitignore'))
    await commitAll(local, 'remove gitignore to emulate an older wiki')
    const h2 = await createHarness()
    onTestFinished(h2.cleanup)
    const attached = await h2.manager.addRepository({ name: 'Attached', location: local })
    expect(attached.ready).toBe(true)
    expect(await git(local, ['log', '-1', '--format=%s'])).toBe('chore: ignore LLM Wiki cache')
    expect(await git(local, ['log', '-1', '--format=%an|%ae|%cn|%ce']))
      .toBe('Local Author|local@example.com|Local Author|local@example.com')
    expect(await git(local, ['config', '--local', '--get', 'user.name'])).toBe('Local Author')
    expect(await git(local, ['config', '--local', '--get', 'user.email'])).toBe('local@example.com')
  })

  it('surfaces the original Git error when no commit identity is configured', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const local = join(h.root, 'no-identity-wiki')
    let failure: unknown
    await withoutGitIdentity(async () => {
      try {
        await h.manager.addRepository({ name: 'No identity', location: local })
      } catch (error: unknown) {
        failure = error
      }
    })
    expect(failure).toMatchObject({ code: 'WIKI_GIT_FAILED' })
    expect(String((failure as Error).message)).toContain('Please tell me who you are')
    expect((await h.store.read()).repositories).toHaveLength(0)
    await expect(git(local, ['rev-parse', '--verify', 'HEAD'])).rejects.toThrow()
  })
})
