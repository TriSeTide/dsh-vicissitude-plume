import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import { describe, expect, it } from 'vitest'
import { createHarness, commitAll, git, withoutGitIdentity } from './helpers.ts'
import { executeWikiCommit } from '../src/wiki/commit.ts'

async function localRepo() {
  const h = await createHarness()
  onTestFinished(h.cleanup)
  const view = await h.manager.addRepository({ name: 'Wiki', location: join(h.root, 'wiki-repo') })
  const ctx = { manager: h.manager, search: h.search, repoId: view.repoId, sessionId: 'session-a' }
  return { h, view, ctx, repoId: view.repoId, localPath: view.localPath }
}

describe('wiki_commit atomicity, idempotency and versions (AC-06, AC-07)', () => {
  it('commits a batch with temp links and trailers, replays the same key, and rejects a different request', async () => {
    const { h, ctx, repoId, localPath } = await localRepo()
    const input = {
      idempotencyKey: 'batch-1',
      note: 'add alpha and beta',
      operations: [
        { op: 'create', tempKey: 'a', title: 'Alpha', kind: 'topic', path: 'wiki/topics/alpha.md', aliases: ['alpha-one'], body: 'Alpha links [[~b|Beta page]].\n' },
        { op: 'create', tempKey: 'b', title: 'Beta', kind: 'topic', path: 'wiki/topics/beta.md', body: 'Beta body 记忆之羽.\n' },
      ],
    }
    const first = await executeWikiCommit(ctx, input)
    expect(first.replayed).toBe(false)
    expect(first.pages).toHaveLength(2)
    const alpha = first.pages.find(page => page.title === 'Alpha')!
    const beta = first.pages.find(page => page.title === 'Beta')!
    expect(alpha.action).toBe('create')
    expect(alpha.revision).toMatch(/^[0-9a-f]{40}$/)
    expect(await git(localPath, ['rev-list', '--count', 'HEAD'])).toBe('2')
    const message = await git(localPath, ['log', '-1', '--format=%B'])
    expect(message).toContain('Actor-Session: session-a')
    expect(message).toContain('Idempotency-Key: batch-1')
    expect(message).toMatch(/Request-Fingerprint: [0-9a-f]{64}/)
    const readAlpha = await h.wiki.read(repoId, { ref: alpha.pageId }) as Record<string, unknown>
    expect(String(readAlpha['body'])).toContain(`[[${beta.pageId}|Beta page]]`)
    expect(String(readAlpha['body'])).not.toContain('[[~b')
    const links = readAlpha['links'] as { pageId: string; exists: boolean; title: string | null }[]
    expect(links[0]).toMatchObject({ pageId: beta.pageId, exists: true, title: 'Beta' })
    const replay = await executeWikiCommit(ctx, input)
    expect(replay.replayed).toBe(true)
    expect(replay.changeSetId).toBe(first.changeSetId)
    expect(replay.pages).toEqual(first.pages)
    expect(await git(localPath, ['rev-list', '--count', 'HEAD'])).toBe('2')
    await expect(executeWikiCommit(ctx, { ...input, operations: [{ op: 'create', title: 'Other', path: 'wiki/other.md', body: 'x' }] }))
      .rejects.toMatchObject({ code: 'WIKI_IDEMPOTENCY_MISMATCH' })
  })

  it('rejects stale baseRevision, keeps old revisions readable, and supports archive/restore', async () => {
    const { h, ctx, repoId, localPath } = await localRepo()
    const created = await executeWikiCommit(ctx, {
      idempotencyKey: 'create-beta',
      operations: [{ op: 'create', tempKey: 'b', title: 'Beta', path: 'wiki/beta.md', body: 'Version one.\n' }],
    })
    const beta = created.pages[0]!
    const revised = await executeWikiCommit(ctx, {
      idempotencyKey: 'revise-beta-1',
      operations: [{ op: 'revise', pageId: beta.pageId, baseRevision: beta.revision, body: 'Version two 记忆之羽.\n' }],
    })
    const betaV2 = revised.pages[0]!
    expect(betaV2.revision).not.toBe(beta.revision)
    expect(await git(localPath, ['rev-list', '--count', 'HEAD'])).toBe('3')
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'revise-stale',
      operations: [{ op: 'revise', pageId: beta.pageId, baseRevision: beta.revision, body: 'should fail' }],
    })).rejects.toMatchObject({ code: 'WIKI_VERSION_CONFLICT' })
    expect(await git(localPath, ['rev-list', '--count', 'HEAD'])).toBe('3')
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(revised.changeSetId)
    const old = await h.wiki.read(repoId, { ref: beta.pageId, revision: beta.revision }) as Record<string, unknown>
    expect(old['body']).toBe('Version one.\n')
    expect(old['isCurrent']).toBe(false)
    expect(old['currentRevision']).toBe(betaV2.revision)
    const expectOldFull = await git(localPath, ['show', `${beta.revision}`])
    expect(expectOldFull).toContain('Version one.')
    const history = await h.wiki.history(repoId, { pageId: beta.pageId }) as { versions: { changeSetId: string; actorSession: string | null; previousRevision: string | null }[]; total: number }
    expect(history.total).toBe(2)
    expect(history.versions[0]?.changeSetId).toBe(revised.changeSetId)
    expect(history.versions[0]?.actorSession).toBe('session-a')
    expect(history.versions[0]?.previousRevision).toBe(beta.revision)
    const archived = await executeWikiCommit(ctx, {
      idempotencyKey: 'archive-beta',
      operations: [{ op: 'archive', pageId: beta.pageId, baseRevision: betaV2.revision }],
    })
    expect(archived.pages[0]?.status).toBe('archived')
    const archivedRevision = archived.pages[0]!.revision
    const defaultSearch = await h.search.search(repoId, { query: '记忆之羽' })
    expect(defaultSearch.items).toHaveLength(0)
    const archivedSearch = await h.search.search(repoId, { query: '记忆之羽', includeArchived: true })
    expect(archivedSearch.items.map(item => item.pageId)).toContain(beta.pageId)
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'revise-archived',
      operations: [{ op: 'revise', pageId: beta.pageId, baseRevision: archivedRevision, body: 'no' }],
    })).rejects.toMatchObject({ code: 'WIKI_PAGE_ARCHIVED' })
    const restored = await executeWikiCommit(ctx, {
      idempotencyKey: 'restore-beta',
      operations: [{ op: 'restore', pageId: beta.pageId, baseRevision: archivedRevision }],
    })
    expect(restored.pages[0]?.status).toBe('active')
    const activeSearch = await h.search.search(repoId, { query: '记忆之羽' })
    expect(activeSearch.items[0]?.pageId).toBe(beta.pageId)
  })

  it('rejects invalid batches without creating a commit or touching the worktree', async () => {
    const { h, ctx, repoId, localPath } = await localRepo()
    const initialHead = await git(localPath, ['rev-parse', 'HEAD'])
    const base = await executeWikiCommit(ctx, {
      idempotencyKey: 'seed',
      operations: [{ op: 'create', tempKey: 'a', title: 'Alpha', path: 'wiki/alpha.md', aliases: ['Shared'], body: 'Alpha.\n' }],
    })
    const alpha = base.pages[0]!
    const head = await git(localPath, ['rev-parse', 'HEAD'])
    expect(head).not.toBe(initialHead)
    const failures: [Record<string, unknown>, string][] = [
      [{ idempotencyKey: 'bad-empty', operations: [] }, 'WIKI_INVALID_OPERATION'],
      [{ idempotencyKey: 'bad-source-no-raw', operations: [{ op: 'createSource', sourceId: 'src_missing_raw', record: { rawPath: 'raw/missing.txt' } }] }, 'WIKI_SOURCE_UNAVAILABLE'],
      [{ idempotencyKey: 'bad-source-raw-without-path', operations: [{ op: 'createSource', sourceId: 'src_missing_path', record: {}, rawContent: 'x' }] }, 'WIKI_INVALID_OPERATION'],
      [{ idempotencyKey: 'bad-source-id', operations: [{ op: 'createSource', sourceId: '../bad', record: {} }] }, 'WIKI_INVALID_OPERATION'],
      [{ idempotencyKey: 'bad-source-record', operations: [{ op: 'createSource', sourceId: 'src_bad_record', record: 'not-object' }] }, 'WIKI_INVALID_OPERATION'],
      [{ idempotencyKey: 'bad-link', operations: [{ op: 'create', title: 'X', path: 'wiki/x.md', body: '[[pg_missing|Missing]]' }] }, 'WIKI_INVALID_LINK'],
      [{ idempotencyKey: 'bad-alias', operations: [{ op: 'create', title: 'X', path: 'wiki/x.md', aliases: ['shared'], body: 'x' }] }, 'WIKI_ALIAS_CONFLICT'],
      [{ idempotencyKey: 'bad-source', operations: [{ op: 'create', title: 'X', path: 'wiki/x.md', sourceRefs: ['src_missing'], body: 'x' }] }, 'WIKI_SOURCE_UNAVAILABLE'],
      [{ idempotencyKey: 'bad-path', operations: [{ op: 'create', title: 'X', path: '../escape.md', body: 'x' }] }, 'WIKI_INVALID_OPERATION'],
      [{ idempotencyKey: 'bad-dup', operations: [
        { op: 'revise', pageId: alpha.pageId, baseRevision: alpha.revision, body: 'one' },
        { op: 'revise', pageId: alpha.pageId, baseRevision: alpha.revision, body: 'two' },
      ] }, 'WIKI_INVALID_OPERATION'],
    ]
    for (const [input, code] of failures) {
      await expect(executeWikiCommit(ctx, input)).rejects.toMatchObject({ code })
      expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(head)
      expect(await git(localPath, ['status', '--porcelain'])).toBe('')
    }
    await writeFile(join(localPath, 'untracked-note.txt'), 'dirty\n')
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'dirty',
      operations: [{ op: 'create', title: 'X', path: 'wiki/x.md', body: 'x' }],
    })).rejects.toMatchObject({ code: 'WIKI_WORKTREE_DIRTY' })
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(head)
    await rm(join(localPath, 'untracked-note.txt'))
    expect((await h.store.read()).repositories).toHaveLength(1)
    expect(repoId).toBeTruthy()
  })
})

describe('search cache, sources and lint (AC-05, AC-09, AC-11)', () => {
  it('rebuilds FTS from HEAD after cache deletion/corruption and never dirties the worktree', async () => {
    const { h, ctx, repoId, localPath } = await localRepo()
    const created = await executeWikiCommit(ctx, {
      idempotencyKey: 'search-seed',
      operations: [
        { op: 'create', title: 'Alpha', path: 'wiki/alpha.md', body: 'Alpha body about gardens.\n' },
        { op: 'create', title: 'Beta', path: 'wiki/beta.md', body: 'Beta body 记忆之羽 handbook.\n' },
      ],
    })
    const cacheDir = join(localPath, '.cache', 'llm-wiki')
    const dbPath = join(cacheDir, 'search.sqlite')
    expect(existsSync(dbPath)).toBe(true)
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')
    const first = await h.search.search(repoId, { query: '记忆之羽' })
    expect(first.index.status).toBe('fresh')
    expect(first.items[0]?.title).toBe('Beta')
    expect(first.items[0]?.snippet).toContain('记忆之羽')
    expect(first.items[0]?.revision).toBe(created.pages.find(page => page.title === 'Beta')?.revision)
    await rm(cacheDir, { recursive: true, force: true })
    expect(existsSync(dbPath)).toBe(false)
    const rebuilt = await h.search.search(repoId, { query: '记忆之羽' })
    expect(rebuilt.index.status).toBe('rebuilt')
    expect(rebuilt.items[0]?.title).toBe('Beta')
    expect(existsSync(dbPath)).toBe(true)
    expect(await git(localPath, ['rev-list', '--count', 'HEAD'])).toBe('2')
    expect(await git(localPath, ['show', 'HEAD:wiki/beta.md'])).toContain('记忆之羽')
    // Short queries use the LIKE fallback against the same cache.
    const short = await h.search.search(repoId, { query: 'Be' })
    expect(short.items.map(item => item.title)).toContain('Beta')
    // Corrupt the SQLite file; the next search rebuilds and succeeds.
    await writeFile(dbPath, 'not a sqlite database')
    const afterCorrupt = await h.search.search(repoId, { query: 'gardens' })
    expect(afterCorrupt.items[0]?.title).toBe('Alpha')
    expect(afterCorrupt.index.status).toBe('rebuilt')
    const none = await h.search.search(repoId, { query: 'zzzz-not-found' })
    expect(none.items).toEqual([])
    expect(none.total).toBe(0)
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')
  })

  it('reads sources and raw snapshots, reports missing sources in lint, and lint never edits pages', async () => {
    const { h, ctx, repoId, localPath } = await localRepo()
    await mkdir(join(localPath, 'sources'), { recursive: true })
    await mkdir(join(localPath, 'raw'), { recursive: true })
    await writeFile(join(localPath, 'raw', 'demo.txt'), 'source snapshot text\n')
    await writeFile(join(localPath, 'sources', 'src_demo.json'), JSON.stringify({ sourceId: 'src_demo', locator: 'notes/demo', sha256: 'abc', rawPath: 'raw/demo.txt' }))
    await commitAll(localPath, 'add demo source')
    const created = await executeWikiCommit(ctx, {
      idempotencyKey: 'source-page',
      operations: [{ op: 'create', title: 'Sourced', path: 'wiki/sourced.md', sourceRefs: ['src_demo'], body: 'Uses a source.\n' }],
    })
    const pageId = created.pages[0]!.pageId
    const source = await h.wiki.read(repoId, { ref: 'src_demo' }) as Record<string, unknown>
    expect(source['kind']).toBe('source')
    expect(source['content']).toBe('source snapshot text\n')
    expect((source['source'] as Record<string, unknown>)['locator']).toBe('notes/demo')
    const read = await h.wiki.read(repoId, { ref: pageId }) as Record<string, unknown>
    expect((read['sources'] as { sourceId: string; available: boolean }[])[0]).toMatchObject({ sourceId: 'src_demo', available: true })
    const clean = await h.wiki.lint(repoId) as { issues: { code: string }[]; head: string }
    expect(clean.issues.map(issue => issue.code)).toContain('index_omission')
    const headBeforeLint = await git(localPath, ['rev-parse', 'HEAD'])
    expect(clean.head).toBe(headBeforeLint)
    await rm(join(localPath, 'raw', 'demo.txt'))
    await commitAll(localPath, 'remove raw snapshot')
    await expect(h.wiki.read(repoId, { ref: 'src_demo' })).rejects.toMatchObject({ code: 'WIKI_SOURCE_UNAVAILABLE' })
    const headBeforeLint2 = await git(localPath, ['rev-parse', 'HEAD'])
    const lint = await h.wiki.lint(repoId) as { issues: { code: string; message: string }[]; ok: boolean }
    expect(lint.issues.some(issue => issue.code === 'missing_source')).toBe(true)
    expect(lint.ok).toBe(false)
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(headBeforeLint2)
    await rm(join(localPath, '.cache'), { recursive: true, force: true })
    const lintMissing = await h.wiki.lint(repoId) as { issues: { code: string }[] }
    expect(lintMissing.issues.map(issue => issue.code)).toContain('fts_missing')
    const search = await h.search.search(repoId, { query: 'source snapshot' })
    expect(search.index.status).toBe('rebuilt')
    expect(await git(localPath, ['diff', '--stat'])).toBe('')
    expect(await readFile(join(localPath, 'sources', 'src_demo.json'), 'utf8')).toContain('src_demo')
  })
})

describe('wiki_commit uses the repository Git identity', () => {
  it('fails with Git original error without identity, then commits with the local Git config', async () => {
    const { h, ctx, repoId, localPath } = await localRepo()
    const headBefore = await git(localPath, ['rev-parse', 'HEAD'])
    const input = {
      idempotencyKey: 'identity-check',
      operations: [{ op: 'create', title: 'Identity', path: 'wiki/identity.md', body: 'Identity body.\n' }],
    }
    let failure: unknown
    await withoutGitIdentity(async () => {
      try {
        await executeWikiCommit(ctx, input)
      } catch (error: unknown) {
        failure = error
      }
    })
    expect(failure).toMatchObject({ code: 'WIKI_GIT_FAILED' })
    expect(String((failure as Error).message)).toContain('Please tell me who you are')
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(headBefore)
    expect((await h.manager.requireRecord(repoId)).pendingReconcile).toBeNull()
    await git(localPath, ['config', '--local', 'user.name', 'Local Wiki Author'])
    await git(localPath, ['config', '--local', 'user.email', 'local-wiki@example.com'])
    const committed = await executeWikiCommit(ctx, input)
    expect(committed.replayed).toBe(false)
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(committed.changeSetId)
    expect(await git(localPath, ['log', '-1', '--format=%an|%ae|%cn|%ce']))
      .toBe('Local Wiki Author|local-wiki@example.com|Local Wiki Author|local-wiki@example.com')
  })
})

describe('wiki_commit source records, notes and operation limit', () => {
  it('creates a source and its raw snapshot with a page in one commit and replays it', async () => {
    const { h, ctx, repoId, localPath } = await localRepo()
    const input = {
      idempotencyKey: 'source-tool-create',
      note: 'add sourced page',
      operations: [
        { op: 'createSource', sourceId: 'src_tool_demo', record: { sourceId: 'src_tool_demo', locator: 'notes/demo', sha256: 'abc', rawPath: 'raw/tool-demo.txt' }, rawContent: 'source snapshot text\n' },
        { op: 'create', title: 'Sourced Tool', path: 'wiki/sourced-tool.md', sourceRefs: ['src_tool_demo'], body: 'Uses a source.\n' },
      ],
    }
    const first = await executeWikiCommit(ctx, input)
    expect(first.pages).toHaveLength(1)
    expect(first.sources).toEqual([{ sourceId: 'src_tool_demo', path: 'sources/src_tool_demo.json', revision: expect.stringMatching(/^[0-9a-f]{40}$/), rawPath: 'raw/tool-demo.txt' }])
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')
    const pageId = first.pages[0]!.pageId
    const read = await h.wiki.read(repoId, { ref: pageId }) as { sources: { sourceId: string; available: boolean; rawPath: string | null }[] }
    expect(read.sources).toEqual([{ sourceId: 'src_tool_demo', available: true, rawPath: 'raw/tool-demo.txt' }])
    const source = await h.wiki.read(repoId, { ref: 'src_tool_demo' }) as { kind: string; content: string; source: Record<string, unknown>; rawPath: string }
    expect(source.kind).toBe('source')
    expect(source.content).toBe('source snapshot text\n')
    expect(source.source['locator']).toBe('notes/demo')
    expect(source.rawPath).toBe('raw/tool-demo.txt')
    const lint = await h.wiki.lint(repoId) as { sourceCount: number; advisory: { code: string }[] }
    expect(lint.sourceCount).toBe(1)
    expect(lint.advisory.map(item => item.code)).not.toContain('no_sources')
    const history = await h.wiki.history(repoId, { pageId }) as { versions: { note: string | null }[] }
    expect(history.versions[0]?.note).toBe('add sourced page')
    const replay = await executeWikiCommit(ctx, input)
    expect(replay.replayed).toBe(true)
    expect(replay.sources).toEqual(first.sources)
    expect(replay.pages).toEqual(first.pages)
    const head = await git(localPath, ['rev-parse', 'HEAD'])
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'source-tool-duplicate',
      operations: [{ op: 'createSource', sourceId: 'src_tool_demo', record: {}, rawContent: 'different' }],
    })).rejects.toMatchObject({ code: 'WIKI_INVALID_OPERATION' })
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(head)
    expect(await git(localPath, ['status', '--porcelain'])).toBe('')
  }, 60_000)

  it('accepts exactly 200 operations and rejects 201 with the actual count', async () => {
    const { ctx, localPath } = await localRepo()
    const operations = Array.from({ length: 200 }, (_, index) => ({
      op: 'create', title: `Limit ${String(index)}`, path: `wiki/limits/${String(index)}.md`, body: `limit ${String(index)}\n`,
    }))
    const atLimit = await executeWikiCommit(ctx, { idempotencyKey: 'limit-200', operations })
    expect(atLimit.pages).toHaveLength(200)
    expect(atLimit.sources).toEqual([])
    const head = await git(localPath, ['rev-parse', 'HEAD'])
    await expect(executeWikiCommit(ctx, {
      idempotencyKey: 'limit-201',
      operations: [...operations, { op: 'create', title: 'One too many', path: 'wiki/limits/201.md', body: 'over\n' }],
    })).rejects.toThrow(/at most 200 entries \(received 201\)/)
    expect(await git(localPath, ['rev-parse', 'HEAD'])).toBe(head)
  }, 180_000)

  it('returns a null history note for commits without wiki_commit notes', async () => {
    const { h, ctx, repoId } = await localRepo()
    const created = await executeWikiCommit(ctx, {
      idempotencyKey: 'note-null-seed',
      operations: [{ op: 'create', title: 'No Note', path: 'wiki/no-note.md', body: 'body\n' }],
    })
    const pageId = created.pages[0]!.pageId
    const first = await h.wiki.history(repoId, { pageId }) as { versions: { note: string | null }[] }
    expect(first.versions[0]?.note).toBeNull()
    await executeWikiCommit(ctx, {
      idempotencyKey: 'note-added',
      note: '  a one-line note\twith spaces  ',
      operations: [{ op: 'revise', pageId, baseRevision: created.pages[0]!.revision, body: 'changed\n' }],
    })
    const second = await h.wiki.history(repoId, { pageId }) as { versions: { note: string | null }[] }
    expect(second.versions[0]?.note).toBe('a one-line note with spaces')
  })
})
