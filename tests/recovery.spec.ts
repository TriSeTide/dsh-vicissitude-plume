import { existsSync } from 'node:fs'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import { describe, expect, it } from 'vitest'
import { createHarness, commitAll, git } from './helpers.ts'
import { executeWikiCommit } from '../src/wiki/commit.ts'

async function seed() {
  const h = await createHarness()
  onTestFinished(h.cleanup)
  const view = await h.manager.addRepository({ name: 'Recovery Wiki', location: join(h.root, 'recovery-wiki') })
  const ctx = { manager: h.manager, search: h.search, repoId: view.repoId, sessionId: 'session-recovery' }
  const first = await executeWikiCommit(ctx, {
    idempotencyKey: 'seed-commit',
    operations: [{ op: 'create', title: 'Seed', path: 'wiki/seed.md', body: 'Seed page.\n' }],
  })
  return { h, view, ctx, repoId: view.repoId, localPath: view.localPath, first }
}

function create(key: string, title: string, path: string) {
  return { idempotencyKey: key, operations: [{ op: 'create', title, path, body: `${title} body.\n` }] }
}

describe('crash-safe reconciliation and CAS (review high-1)', () => {
  it('recovers a crash right after update-ref by safely fast-forwarding the worktree on the next commit', async () => {
    const { h, ctx, repoId, localPath } = await seed()
    const oldHead = await git(localPath, ['rev-parse', 'HEAD'])
    let crashedHead = ''
    await expect(executeWikiCommit(ctx, create('crash-1', 'Crash One', 'wiki/crash-one.md'), undefined, {
      afterUpdateRef: ({ newHead }) => { crashedHead = newHead; throw new Error('simulated crash after update-ref') },
    })).rejects.toThrow('simulated crash after update-ref')
    expect(crashedHead).toMatch(/^[0-9a-f]{40}$/)
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(crashedHead)
    expect(existsSync(join(localPath, 'wiki', 'crash-one.md'))).toBe(false)
    const pending = await h.manager.requireRecord(repoId)
    expect(pending.pendingReconcile).toEqual({ oldHead, newHead: crashedHead })
    expect(pending.recovery).toBeNull()
    // There was no recovery marker yet (crash window). The next commit must detect the pending pair,
    // safely advance the worktree, and then commit without overwriting anything.
    const next = await executeWikiCommit(ctx, create('after-crash', 'After Crash', 'wiki/after-crash.md'))
    expect(next.recovery).toBeNull()
    expect(next.parentChangeSetId).toBe(crashedHead)
    expect(existsSync(join(localPath, 'wiki', 'crash-one.md'))).toBe(true)
    expect(existsSync(join(localPath, 'wiki', 'after-crash.md'))).toBe(true)
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')
    const settled = await h.manager.requireRecord(repoId)
    expect(settled.pendingReconcile).toBeNull()
    expect(settled.recovery).toBeNull()
  })

  it('never overwrites a user edit that races the checkout; commit stays durable and the next commit refuses', async () => {
    const { h, ctx, repoId, localPath, first } = await seed()
    const seedPage = first.pages[0]!
    const targetFile = join(localPath, seedPage.path)
    const beforeContent = await readFile(targetFile, 'utf8')
    const raced = await executeWikiCommit(ctx, {
      idempotencyKey: 'race-commit',
      operations: [
        { op: 'revise', pageId: seedPage.pageId, baseRevision: seedPage.revision, body: 'Seed revised in batch.\\n' },
        { op: 'create', title: 'Raced', path: 'wiki/raced.md', body: 'Raced page.\\n' },
      ],
    }, undefined, {
      beforeWorktreeSync: async () => {
        await appendFile(targetFile, '\\nUSER EDIT AFTER DIRTY CHECK\\n')
      },
    })
    expect(raced.recovery).not.toBeNull()
    expect(raced.recovery).toContain('local changes were left untouched')
    expect(raced.changeSetId).toBe(await git(localPath, ['rev-parse', 'HEAD']))
    // The race edit is preserved even though HEAD moved to the new commit.
    expect(await readFile(targetFile, 'utf8')).toContain('USER EDIT AFTER DIRTY CHECK')
    const head = await git(localPath, ['rev-parse', 'HEAD'])
    const marked = await h.manager.requireRecord(repoId)
    expect(marked.recovery).not.toBeNull()
    expect(marked.pendingReconcile?.newHead).toBe(head)
    // The reviewer reproduction: with a recovery marker and a user edit, the next wiki_commit must not
    // return committed:true or call checkout; it fails with WIKI_RECOVERY_CONFLICT and keeps the file.
    await expect(executeWikiCommit(ctx, create('blocked-commit', 'Blocked', 'wiki/blocked.md')))
      .rejects.toMatchObject({ code: 'WIKI_RECOVERY_CONFLICT' })
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(head)
    expect(await readFile(targetFile, 'utf8')).toContain('USER EDIT AFTER DIRTY CHECK')
    expect(existsSync(join(localPath, 'wiki', 'blocked.md'))).toBe(false)
    const stillMarked = await h.manager.requireRecord(repoId)
    expect(stillMarked.recovery).not.toBeNull()
    expect(stillMarked.pendingReconcile).not.toBeNull()
    // Manual recovery path: once the user restores the old content, the same next commit safely reconciles
    // the pending switch (revising the seed page and adding wiki/raced.md) and then commits.
    await writeFile(targetFile, beforeContent, 'utf8')
    const recovered = await executeWikiCommit(ctx, create('blocked-commit', 'Blocked', 'wiki/blocked.md'))
    expect(recovered.recovery).toBeNull()
    expect(existsSync(join(localPath, 'wiki', 'raced.md'))).toBe(true)
    expect(existsSync(join(localPath, 'wiki', 'blocked.md'))).toBe(true)
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')
    const settled = await h.manager.requireRecord(repoId)
    expect(settled.recovery).toBeNull()
    expect(settled.pendingReconcile).toBeNull()
  })
  it('clears a pre-update-ref intent after a crash and leaves the original HEAD intact', async () => {
    const { h, ctx, repoId, localPath } = await seed()
    const oldHead = await git(localPath, ['rev-parse', 'HEAD'])
    let beforeCalls = 0
    await expect(executeWikiCommit(ctx, create('pre-ref-crash', 'Pre Ref', 'wiki/pre-ref.md'), undefined, {
      beforeUpdateRef: () => { beforeCalls += 1; throw new Error('simulated crash before update-ref') },
    })).rejects.toThrow('simulated crash before update-ref')
    expect(beforeCalls).toBe(1)
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(oldHead)
    const pending = await h.manager.requireRecord(repoId)
    expect(pending.pendingReconcile).toEqual({ oldHead, newHead: expect.any(String) })
    // Retrying the same logical request clears the stale intent and commits normally.
    const retried = await executeWikiCommit(ctx, create('pre-ref-crash', 'Pre Ref', 'wiki/pre-ref.md'))
    expect(retried.replayed).toBe(false)
    expect(existsSync(join(localPath, 'wiki', 'pre-ref.md'))).toBe(true)
    const settled = await h.manager.requireRecord(repoId)
    expect(settled.pendingReconcile).toBeNull()
    expect(settled.recovery).toBeNull()
  })

  it('rejects the update-ref CAS when HEAD moves concurrently and reports WIKI_REF_CONFLICT without a commit', async () => {
    const { h, ctx, repoId, localPath } = await seed()
    let externalHead = ''
    await expect(executeWikiCommit(ctx, create('cas-loser', 'CAS Loser', 'wiki/cas-loser.md'), undefined, {
      beforeUpdateRef: async () => {
        await writeFile(join(localPath, 'external.txt'), 'external work\n')
        externalHead = await commitAll(localPath, 'external concurrent commit')
      },
    })).rejects.toMatchObject({ code: 'WIKI_REF_CONFLICT' })
    expect(externalHead).toMatch(/^[0-9a-f]{40}$/)
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(externalHead)
    expect(existsSync(join(localPath, 'wiki', 'cas-loser.md'))).toBe(false)
    const settled = await h.manager.requireRecord(repoId)
    expect(settled.pendingReconcile).toBeNull()
    expect(settled.recovery).toBeNull()
    // After re-reading the new HEAD a later commit still works.
    const next = await executeWikiCommit(ctx, create('cas-winner-next', 'Next', 'wiki/next.md'))
    expect(next.parentChangeSetId).toBe(externalHead)
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(next.changeSetId)
  })
})