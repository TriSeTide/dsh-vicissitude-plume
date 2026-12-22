/**
 * The single write path: validate a batch of page operations, build a new
 * Git tree/commit with plumbing in a temporary index, atomically switch HEAD
 * with an expected-old update-ref, then reconcile the worktree and cache.
 * @module @trisetide/vicissitude-plume/wiki/commit
 */

import { createHash } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WikiError, errorMessage } from '../errors.ts'
import type { RepoManager } from '../repo/manager.ts'
import {
  commitInfo, currentBranch, headCommit, listTree, parseTrailers, readBlobs,
  worktreeStatus, identityArgs, type CommitInfo,
} from '../repo/gitRepo.ts'
import { finishCommitReconcile, reconcileBeforeWrite } from '../repo/reconcile.ts'
import { runGit } from '../repo/git.ts'
import type { SyncState } from '../types.ts'
import {
  newPageId, normalizeWikiPath, parseLinks, parsePage, serializePage, type PageMeta,
} from './pages.ts'
import { cacheDirFor, type SearchService } from './search.ts'
import { loadSnapshot, type RepoSnapshot } from './snapshot.ts'

export type CommitAction = 'create' | 'revise' | 'archive' | 'restore'

export interface CommitOperationInput {
  readonly op?: unknown
  readonly tempKey?: unknown
  readonly title?: unknown
  readonly kind?: unknown
  readonly path?: unknown
  readonly body?: unknown
  readonly sourceRefs?: unknown
  readonly pageId?: unknown
  readonly baseRevision?: unknown
  readonly aliases?: unknown
}

export interface WikiCommitInput {
  readonly idempotencyKey?: unknown
  readonly operations?: unknown
  readonly note?: unknown
}

export interface CommitPageResult {
  readonly pageId: string
  readonly path: string
  readonly revision: string
  readonly title: string
  readonly status: 'active' | 'archived'
  readonly kind?: string
  readonly action: CommitAction
}

export interface WikiCommitResult {
  readonly repoId: string
  readonly changeSetId: string
  readonly parentChangeSetId: string | null
  readonly head: string
  readonly replayed: boolean
  readonly pages: readonly CommitPageResult[]
  readonly sync: SyncState
  readonly recovery: string | null
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(item => canonical(item)).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
}

function fingerprintOf(input: WikiCommitInput): string {
  return createHash('sha256').update(canonical({ operations: input.operations, note: input.note ?? null })).digest('hex')
}

async function findCommitByKey(cwd: string, key: string): Promise<{ commit: string; info: CommitInfo } | undefined> {
  const needle = `Idempotency-Key: ${key}`
  const result = await runGit(['log', '--format=%H', '--fixed-strings', `--grep=${needle}`, 'HEAD'], {
    cwd, allowNonZero: true,
  })
  if (result.code !== 0) return undefined
  const hashes = result.stdout.toString('utf8').split('\n').map(line => line.trim()).filter(line => line !== '')
  for (const hash of hashes) {
    const info = await commitInfo(cwd, hash)
    if (parseTrailers(info.message).idempotencyKey === key) return { commit: hash, info }
  }
  return undefined
}

async function replayResult(
  cwd: string, commit: string, info: CommitInfo,
): Promise<{ parent: string | null; pages: CommitPageResult[] }> {
  const parent = info.parents[0] ?? null
  const childEntries = (await listTree(cwd, commit, ['wiki'])).filter(entry => entry.type === 'blob' && entry.path.endsWith('.md'))
  const parentEntries = parent === null ? [] : (await listTree(cwd, parent, ['wiki'])).filter(entry => entry.type === 'blob' && entry.path.endsWith('.md'))
  const parentByPath = new Map(parentEntries.map(entry => [entry.path, entry.oid] as const))
  const changed = childEntries.filter(entry => parentByPath.get(entry.path) !== entry.oid)
  const childBlobs = await readBlobs(cwd, changed.map(entry => entry.oid))
  const parentOids = changed.map(entry => parentByPath.get(entry.path)).filter((oid): oid is string => oid !== undefined)
  const parentBlobs = await readBlobs(cwd, parentOids)
  const pages: CommitPageResult[] = []
  for (const entry of changed) {
    const bytes = childBlobs.get(entry.oid)
    if (bytes === undefined) throw new WikiError('WIKI_STORE_CORRUPT', `missing blob for ${entry.path}`)
    const parsed = parsePage(bytes.toString('utf8'), entry.path, entry.oid)
    if (!parsed.ok) throw new WikiError('WIKI_STORE_CORRUPT', parsed.error)
    const previousOid = parentByPath.get(entry.path)
    let action: CommitAction = 'create'
    if (previousOid !== undefined) {
      const previousBytes = parentBlobs.get(previousOid)
      const previous = previousBytes === undefined ? undefined : parsePage(previousBytes.toString('utf8'), entry.path, previousOid)
      action = previous !== undefined && previous.ok && previous.page.meta.status === 'active' && parsed.page.meta.status === 'archived'
        ? 'archive'
        : previous !== undefined && previous.ok && previous.page.meta.status === 'archived' && parsed.page.meta.status === 'active'
          ? 'restore'
          : 'revise'
    }
    const meta = parsed.page.meta
    pages.push({
      pageId: meta.pageId, path: entry.path, revision: entry.oid, title: meta.title, status: meta.status,
      ...(meta.kind === undefined ? {} : { kind: meta.kind }), action,
    })
  }
  pages.sort((left, right) => left.path.localeCompare(right.path))
  return { parent, pages }
}

function stringField(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new WikiError('WIKI_INVALID_OPERATION', `${label} must be a string`)
  return value
}

function optionalStringList(value: unknown, label: string): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new WikiError('WIKI_INVALID_OPERATION', `${label} must be an array of strings`)
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') throw new WikiError('WIKI_INVALID_OPERATION', `${label} must contain only strings`)
    const trimmed = item.trim()
    if (trimmed === '') throw new WikiError('WIKI_INVALID_OPERATION', `${label} entries must not be empty`)
    if (!result.includes(trimmed)) result.push(trimmed)
  }
  return result
}

function validateTitle(value: unknown, required: boolean): string | undefined {
  if (value === undefined && !required) return undefined
  const title = stringField(value, 'title').trim()
  if (title === '') throw new WikiError('WIKI_INVALID_OPERATION', 'title must not be empty')
  if (title.length > 500) throw new WikiError('WIKI_INVALID_OPERATION', 'title must be at most 500 characters')
  return title
}

function validateKind(value: unknown): string | undefined {
  if (value === undefined) return undefined
  const kind = stringField(value, 'kind').trim()
  if (kind === '') return undefined
  if (kind.length > 80) throw new WikiError('WIKI_INVALID_OPERATION', 'kind must be at most 80 characters')
  return kind
}

function validateAliases(value: unknown): string[] | undefined {
  const aliases = optionalStringList(value, 'aliases')
  if (aliases === undefined) return undefined
  if (aliases.length > 50) throw new WikiError('WIKI_INVALID_OPERATION', 'aliases must have at most 50 entries')
  for (const alias of aliases) {
    if (alias.length > 200) throw new WikiError('WIKI_INVALID_OPERATION', 'each alias must be at most 200 characters')
  }
  return aliases
}

interface PreparedPage {
  readonly pageId: string
  readonly path: string
  readonly action: CommitAction
  readonly meta: PageMeta
  readonly body: string
}

function preparePages(operations: readonly CommitOperationInput[], snapshot: RepoSnapshot): PreparedPage[] {
  const prepared: PreparedPage[] = []
  const newIdsByTempKey = new Map<string, string>()
  const newPageIds = new Set<string>()
  const batchPaths = new Map<string, string>()
  const seenPageIds = new Set<string>()
  const conflicts: string[] = []
  const existingIds = new Set(snapshot.byId.keys())

  // First pass: validate operation shapes, allocate page ids for creates, and detect batch duplicates.
  const shapeChecked: ({ kind: 'create'; op: CommitOperationInput; pageId: string; path: string; tempKey: string | undefined } | ({ kind: 'revise' | 'archive' | 'restore'; op: CommitOperationInput; pageId: string; baseRevision: string }))[] = operations.map((raw, index): { kind: 'create'; op: CommitOperationInput; pageId: string; path: string; tempKey: string | undefined } | { kind: 'revise' | 'archive' | 'restore'; op: CommitOperationInput; pageId: string; baseRevision: string } => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new WikiError('WIKI_INVALID_OPERATION', `operations[${String(index)}] must be an object`)
    }
    const op = raw as CommitOperationInput
    const kind = op.op
    if (kind !== 'create' && kind !== 'revise' && kind !== 'archive' && kind !== 'restore') {
      throw new WikiError('WIKI_INVALID_OPERATION', `operations[${String(index)}].op must be create, revise, archive, or restore`)
    }
    if (kind === 'create') {
      let tempKey: string | undefined
      if (op.tempKey !== undefined) {
        const key = stringField(op.tempKey, 'tempKey')
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) throw new WikiError('WIKI_INVALID_OPERATION', `invalid tempKey: ${key}`)
        if (newIdsByTempKey.has(key)) throw new WikiError('WIKI_INVALID_OPERATION', `duplicate tempKey in batch: ${key}`)
        tempKey = key
        const pageId = newPageId()
        while (existingIds.has(pageId) || newPageIds.has(pageId)) { /* extremely unlikely; allocate again below */ break }
        newIdsByTempKey.set(key, pageId)
      }
      const pageId = tempKey === undefined ? newPageId() : newIdsByTempKey.get(tempKey)!
      newPageIds.add(pageId)
      const normalized = normalizeWikiPath(stringField(op.path, 'path'))
      if (!normalized.ok) throw new WikiError('WIKI_INVALID_OPERATION', normalized.error)
      if (snapshot.byPath.has(normalized.path)) throw new WikiError('WIKI_PAGE_EXISTS', `page path already exists: ${normalized.path}`)
      if (batchPaths.has(normalized.path)) throw new WikiError('WIKI_INVALID_OPERATION', `duplicate create path in batch: ${normalized.path}`)
      batchPaths.set(normalized.path, pageId)
      validateTitle(op.title, true)
      validateKind(op.kind)
      validateAliases(op.aliases)
      if (typeof op.body !== 'string') throw new WikiError('WIKI_INVALID_OPERATION', 'create.body must be a string')
      optionalStringList(op.sourceRefs, 'sourceRefs')
      return { kind, op, pageId, path: normalized.path, tempKey }
    }
    const pageId = stringField(op.pageId, 'pageId').trim()
    if (pageId === '') throw new WikiError('WIKI_INVALID_OPERATION', 'pageId must not be empty')
    if (seenPageIds.has(pageId)) throw new WikiError('WIKI_INVALID_OPERATION', `page appears more than once in batch: ${pageId}`)
    seenPageIds.add(pageId)
    const baseRevision = stringField(op.baseRevision, 'baseRevision').trim()
    if (baseRevision === '') throw new WikiError('WIKI_INVALID_OPERATION', 'baseRevision is required')
    if (kind === 'revise') {
      if (typeof op.body !== 'string') throw new WikiError('WIKI_INVALID_OPERATION', 'revise.body must be a string')
      validateTitle(op.title, false)
      validateAliases(op.aliases)
      optionalStringList(op.sourceRefs, 'sourceRefs')
    }
    return { kind, op, pageId, baseRevision }
  })

  // Validate every referenced page and baseRevision before constructing anything.
  for (const item of shapeChecked) {
    if (item.kind === 'create') continue
    const current = snapshot.byId.get(item.pageId)
    if (current === undefined) throw new WikiError('WIKI_PAGE_NOT_FOUND', `page not found: ${item.pageId}`)
    if (current.blob !== item.baseRevision) {
      conflicts.push(`${item.pageId} (${current.path}): expected baseRevision ${item.baseRevision}, current is ${current.blob}`)
    }
    if (item.kind === 'revise' && current.meta.status === 'archived') {
      throw new WikiError('WIKI_PAGE_ARCHIVED', `page is archived; restore it before revising: ${item.pageId}`)
    }
    if (item.kind === 'archive' && current.meta.status !== 'active') {
      throw new WikiError('WIKI_INVALID_OPERATION', `page is already archived: ${item.pageId}`)
    }
    if (item.kind === 'restore' && current.meta.status !== 'archived') {
      throw new WikiError('WIKI_INVALID_OPERATION', `page is not archived: ${item.pageId}`)
    }
  }
  if (conflicts.length > 0) {
    throw new WikiError('WIKI_VERSION_CONFLICT', `baseRevision conflict; nothing was committed: ${conflicts.join('; ')}`)
  }

  const knownSources = snapshot.sources
  const requireSources = (refs: readonly string[]): void => {
    for (const ref of refs) {
      if (!knownSources.has(ref)) throw new WikiError('WIKI_SOURCE_UNAVAILABLE', `source is missing or unreadable at HEAD: ${ref}`)
    }
  }
  const finalIds = new Set([...snapshot.byId.keys(), ...newIdsByTempKey.values()])
  for (const item of shapeChecked) { if (item.kind === 'create') finalIds.add(item.pageId) }

  const validateBodyLinks = (body: string, pageId: string): void => {
    const parsed = parseLinks(body)
    if (parsed.invalid.length > 0) {
      throw new WikiError('WIKI_INVALID_LINK', `invalid wiki link syntax in ${pageId}: ${parsed.invalid.slice(0, 3).join(', ')}`)
    }
    for (const link of parsed.links) {
      if (link.pageId.startsWith('~')) throw new WikiError('WIKI_INVALID_LINK', `unresolved temporary link in ${pageId}: ${link.raw}`)
      if (!finalIds.has(link.pageId)) throw new WikiError('WIKI_INVALID_LINK', `link target does not exist in this repository: ${link.raw}`)
    }
  }

  for (const item of shapeChecked) {
    if (item.kind === 'create') {
      const op = item.op
      let body = item.op.body as string
      body = body.replace(/\[\[~([A-Za-z0-9_-]+)\|([^\]|]+)\]\]/g, (match, key: string, label: string) => {
        const resolved = newIdsByTempKey.get(key)
        return resolved === undefined ? match : `[[${resolved}|${label}]]`
      })
      validateBodyLinks(body, item.pageId)
      const sourceRefs = optionalStringList(op.sourceRefs, 'sourceRefs') ?? []
      requireSources(sourceRefs)
      prepared.push({
        pageId: item.pageId, path: item.path, action: 'create', body,
        meta: {
          pageId: item.pageId, title: (item.op.title as string).trim(),
          ...(validateKind(op.kind) === undefined ? {} : { kind: validateKind(op.kind)! }),
          aliases: validateAliases(op.aliases) ?? [], status: 'active', sources: sourceRefs,
        },
      })
      continue
    }
    const current = snapshot.byId.get(item.pageId)!
    if (item.kind === 'archive' || item.kind === 'restore') {
      prepared.push({
        pageId: item.pageId, path: current.path, action: item.kind, body: current.body,
        meta: { ...current.meta, status: item.kind === 'archive' ? 'archived' : 'active' },
      })
      continue
    }
    const op = item.op
    const body = op.body as string
    validateBodyLinks(body, item.pageId)
    const title = validateTitle(op.title, false) ?? current.meta.title
    const kind = op.kind === undefined ? current.meta.kind : validateKind(op.kind)
    const aliases = validateAliases(op.aliases) ?? current.meta.aliases
    let sources = current.meta.sources
    if (op.sourceRefs !== undefined) {
      const refs = optionalStringList(op.sourceRefs, 'sourceRefs') ?? []
      requireSources(refs)
      sources = refs
    }
    const meta: PageMeta = {
      pageId: current.meta.pageId, title,
      ...(kind === undefined ? {} : { kind }),
      aliases, status: current.meta.status, sources,
    }
    prepared.push({ pageId: item.pageId, path: current.path, action: 'revise', body, meta })
  }

  // Conflict-free aliases across every page after applying the batch.
  const aliasOwners = new Map<string, string[]>()
  const addAliases = (pageId: string, aliases: readonly string[]): void => {
    for (const alias of aliases) {
      const key = alias.trim().toLowerCase()
      if (key === '') continue
      const owners = aliasOwners.get(key) ?? []
      owners.push(pageId)
      aliasOwners.set(key, owners)
    }
  }
  for (const page of snapshot.pages) {
    const replacement = prepared.find(entry => entry.pageId === page.meta.pageId)
    if (replacement === undefined) addAliases(page.meta.pageId, page.meta.aliases)
  }
  for (const entry of prepared) addAliases(entry.pageId, entry.meta.aliases)
  const aliasConflicts: string[] = []
  for (const [alias, owners] of aliasOwners) {
    if (new Set(owners).size > 1 || owners.length > 1) {
      aliasConflicts.push(`${alias} (${[...new Set(owners)].join(', ')})`)
    }
  }
  if (aliasConflicts.length > 0) {
    throw new WikiError('WIKI_ALIAS_CONFLICT', `duplicate alias across pages: ${aliasConflicts.slice(0, 10).join('; ')}`)
  }
  return prepared
}

export interface CommitContext {
  readonly manager: RepoManager
  readonly search: SearchService
  readonly repoId: string
  readonly sessionId: string
}

/** Test-only hooks; production calls omit them. */
export interface CommitHooks {
  readonly beforeUpdateRef?: (info: { oldHead: string; newHead: string }) => Promise<void> | void
  readonly afterUpdateRef?: (info: { oldHead: string; newHead: string }) => Promise<void> | void
  readonly beforeWorktreeSync?: (info: { oldHead: string; newHead: string }) => Promise<void> | void
}

/** Execute one wiki_commit batch. Caller must already hold the repository lock. */
export async function executeWikiCommit(ctx: CommitContext, input: WikiCommitInput, signal?: AbortSignal, hooks: CommitHooks = {}): Promise<WikiCommitResult> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new WikiError('WIKI_INVALID_INPUT', 'wiki_commit input must be an object')
  }
  const key = input.idempotencyKey
  if (typeof key !== 'string' || key.trim() === '' || key.length > 200 || /[\r\n]/.test(key)) {
    throw new WikiError('WIKI_INVALID_INPUT', 'idempotencyKey must be a non-empty single-line string of at most 200 characters')
  }
  if (!Array.isArray(input.operations) || input.operations.length === 0 || input.operations.length > 200) {
    throw new WikiError('WIKI_INVALID_OPERATION', 'operations must be a non-empty array of at most 200 entries')
  }
  if (input.note !== undefined && typeof input.note !== 'string') throw new WikiError('WIKI_INVALID_INPUT', 'note must be a string')
  const note = typeof input.note === 'string' ? input.note.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 500) : undefined
  if (typeof ctx.sessionId !== 'string' || ctx.sessionId.trim() === '' || /[\r\n]/.test(ctx.sessionId)) {
    throw new WikiError('WIKI_ACTOR_REQUIRED', 'wiki_commit requires an active calling Session')
  }
  const fingerprint = fingerprintOf({ operations: input.operations, note })
  await reconcileBeforeWrite({ manager: ctx.manager, search: ctx.search }, ctx.repoId, signal)
  let record = await ctx.manager.requireRecord(ctx.repoId)
  const cwd = record.localPath
  const signalOption = signal === undefined ? {} : { signal }

  // Idempotent replay is checked before baseRevision validation so a lost response can be recovered later.
  const replay = await findCommitByKey(cwd, key)
  if (replay !== undefined) {
    const stored = parseTrailers(replay.info.message).requestFingerprint
    if (stored !== fingerprint) {
      throw new WikiError('WIKI_IDEMPOTENCY_MISMATCH', `idempotency key was already used for a different request: ${key}`)
    }
    const rebuilt = await replayResult(cwd, replay.commit, replay.info)
    let sync = record.sync
    if (sync.state === 'pending' && record.autoPush) {
      try { sync = await ctx.manager.pushNow(ctx.repoId, signal) } catch { sync = (await ctx.manager.requireRecord(ctx.repoId)).sync }
    }
    return {
      repoId: ctx.repoId, changeSetId: replay.commit, parentChangeSetId: rebuilt.parent,
      head: replay.commit, replayed: true, pages: rebuilt.pages, sync,
      recovery: record.recovery,
    }
  }

  const head = await headCommit(cwd, signalOption)
  if (head === undefined) throw new WikiError('WIKI_STORE_UNAVAILABLE', 'repository has no HEAD commit')
  const branch = await currentBranch(cwd, signalOption)
  if (branch !== record.branch) {
    throw new WikiError('WIKI_BRANCH_MISMATCH', `repository is on branch ${branch ?? '(detached)'} but configured for ${record.branch}`)
  }
  const status = await worktreeStatus(cwd, signal)
  if (!status.clean) {
    throw new WikiError('WIKI_WORKTREE_DIRTY', `worktree has uncommitted changes; refusing to overwrite: ${status.changes.slice(0, 5).join('; ')}`)
  }
  const snapshot = await loadSnapshot(ctx.manager, ctx.repoId, head, signal)
  const prepared = preparePages(input.operations as CommitOperationInput[], snapshot)
  const identity = ctx.manager.getIdentity()
  const cacheDir = cacheDirFor(cwd)
  await mkdir(cacheDir, { recursive: true })
  const token = `${String(process.pid)}-${Date.now().toString(36)}`
  const temporaryIndex = join(cacheDir, `commit-${token}.index`)
  const messageFile = join(cacheDir, `commit-${token}.message`)
  const indexEnv = { GIT_INDEX_FILE: temporaryIndex }
  try {
    await runGit(['read-tree', head], { cwd, env: indexEnv, ...signalOption })
    const results: { page: PreparedPage; revision: string }[] = []
    for (const page of prepared) {
      const content = serializePage(page.meta, page.body)
      const hashed = await runGit(['hash-object', '-w', '--stdin'], { cwd, input: content, ...signalOption })
      const blob = hashed.stdout.toString('utf8').trim()
      await runGit(['update-index', '--add', '--cacheinfo', '100644', blob, page.path], { cwd, env: indexEnv, ...signalOption })
      results.push({ page, revision: blob })
    }
    const tree = (await runGit(['write-tree'], { cwd, env: indexEnv, ...signalOption })).stdout.toString('utf8').trim()
    const counts = new Map<CommitAction, number>()
    for (const page of prepared) counts.set(page.action, (counts.get(page.action) ?? 0) + 1)
    const summary = (['create', 'revise', 'archive', 'restore'] as const)
      .filter(action => (counts.get(action) ?? 0) > 0)
      .map(action => `${action} ${String(counts.get(action))}`)
      .join(', ')
    const lines = [`wiki: ${summary}`, '']
    if (note !== undefined && note !== '') lines.push(note, '')
    lines.push(`Actor-Session: ${ctx.sessionId}`, `Idempotency-Key: ${key}`, `Request-Fingerprint: ${fingerprint}`)
    const message = `${lines.join('\n')}\n`
    await writeFile(messageFile, message, 'utf8')
    const identityEnv: Record<string, string> = {
      GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email,
      GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email,
    }
    const commitOutput = await runGit([
      ...identityArgs(identity), 'commit-tree', tree, '-p', head, '-F', messageFile,
    ], { cwd, env: identityEnv, ...signalOption })
    const newCommit = commitOutput.stdout.toString('utf8').trim()
    // Persist the intended switch BEFORE update-ref so a crash at any point leaves a recoverable pending pair.
    await ctx.manager.setPendingReconcile(ctx.repoId, { oldHead: head, newHead: newCommit })
    await hooks.beforeUpdateRef?.({ oldHead: head, newHead: newCommit })
    const update = await runGit(['update-ref', '-m', `wiki_commit ${key.slice(0, 40)}`, 'HEAD', newCommit, head], {
      cwd, allowNonZero: true, ...signalOption,
    })
    if (update.code !== 0) {
      try { await ctx.manager.setPendingReconcile(ctx.repoId, null) } catch { /* leave recovery details to the thrown error */ }
      const after = await headCommit(cwd, signalOption)
      if (after !== head) {
        throw new WikiError('WIKI_REF_CONFLICT', `HEAD moved concurrently from ${head} to ${after ?? '(unknown)'}; re-read and retry`)
      }
      throw new WikiError('WIKI_GIT_FAILED', `cannot switch HEAD atomically: ${update.stderr.trim()}`)
    }
    // A hook throwing here simulates a process crash right after the ref switch (pending pair remains).
    await hooks.afterUpdateRef?.({ oldHead: head, newHead: newCommit })
    const commitPages: CommitPageResult[] = results.map(({ page, revision }) => ({
      pageId: page.pageId, path: page.path, revision, title: page.meta.title, status: page.meta.status,
      ...(page.meta.kind === undefined ? {} : { kind: page.meta.kind }), action: page.action,
    })).sort((left, right) => left.path.localeCompare(right.path))

    // HEAD now points at the complete new commit. Safe reconciliation failures are recorded, never reported as commit failure.
    let recovery: string | null
    try {
      recovery = await finishCommitReconcile(
        { manager: ctx.manager, search: ctx.search }, ctx.repoId, head, newCommit, signal, hooks.beforeWorktreeSync,
      )
    } catch (error: unknown) {
      recovery = `post-commit reconciliation failed: ${errorMessage(error)}`
    }
    let sync = record.sync
    try { sync = await ctx.manager.afterCommit(ctx.repoId, signal) } catch {
      sync = { state: 'pending', lastError: 'sync state update failed', lastErrorCode: 'WIKI_GIT_FAILED', lastAttemptAt: new Date().toISOString(), commitsAhead: record.sync.commitsAhead + 1 }
    }
    return {
      repoId: ctx.repoId, changeSetId: newCommit, parentChangeSetId: head, head: newCommit,
      replayed: false, pages: commitPages, sync, recovery,
    }
  } finally {
    await rm(temporaryIndex, { force: true }).catch(() => undefined)
    await rm(messageFile, { force: true }).catch(() => undefined)
  }
}