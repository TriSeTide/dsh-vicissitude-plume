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
import { syncForBranch } from '../repo/manager.ts'
import { branchNotFoundError, validateBranchName } from '../repo/branches.ts'
import {
  branchCommit, commitInfo, currentBranch, listLocalBranches, listTree, parseTrailers, readBlobs,
  remoteBranchCommit, worktreeStatus, type CommitInfo,
} from '../repo/gitRepo.ts'
import { finishCommitReconcile, reconcileBeforeWrite } from '../repo/reconcile.ts'
import { syncRemoteBranch } from '../repo/remote-sync.ts'
import { runGit } from '../repo/git.ts'
import type { SyncState } from '../types.ts'
import {
  newPageId, normalizeRepoPath, normalizeWikiPath, parseLinks, parsePage, serializePage, type PageMeta,
} from './pages.ts'
import { cacheDirFor, type SearchService } from './search.ts'
import { loadSnapshot, parseSourceRecord, type RepoSnapshot } from './snapshot.ts'
import { MAX_WIKI_COMMIT_OPERATIONS } from '../types.ts'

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
  readonly sourceId?: unknown
  readonly record?: unknown
  readonly rawContent?: unknown
}

/** Result of a source record created by wiki_commit. */
export interface CommitSourceResult {
  readonly sourceId: string
  readonly path: string
  readonly revision: string
  readonly rawPath: string | null
}

export interface WikiCommitInput {
  readonly idempotencyKey?: unknown
  readonly operations?: unknown
  readonly note?: unknown
  /** Target local branch; omitted uses the repository default branch. */
  readonly branch?: unknown
  /** Explicitly create the target branch from the default branch HEAD before committing. */
  readonly createBranch?: unknown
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
  readonly branch: string
  readonly createdBranch: boolean
  readonly changeSetId: string
  readonly parentChangeSetId: string | null
  readonly head: string
  readonly replayed: boolean
  readonly pages: readonly CommitPageResult[]
  readonly sources: readonly CommitSourceResult[]
  readonly sync: SyncState
  readonly recovery: string | null
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(item => canonical(item)).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
}

/** Normalize the optional commit note exactly as the pre-multibranch implementation did. */
export function normalizeCommitNote(value: unknown): string | undefined {
  return typeof value === 'string' ? value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 500) : undefined
}

/** Fixed branch-scoped request fingerprint for commits written since the multi-branch fix. */
export function branchRequestFingerprint(operations: unknown, normalizedNote: string | undefined, branch: string): string {
  return createHash('sha256').update(canonical({ operations, note: normalizedNote ?? null, branch })).digest('hex')
}

/** Original pre-multibranch fingerprint (operations + normalized note only), accepted only for legacy commits. */
export function legacyRequestFingerprint(operations: unknown, normalizedNote: string | undefined): string {
  return createHash('sha256').update(canonical({ operations, note: normalizedNote ?? null })).digest('hex')
}

async function findCommitByKey(cwd: string, key: string, ref: string): Promise<{ commit: string; info: CommitInfo } | undefined> {
  const needle = `Idempotency-Key: ${key}`
  const result = await runGit(['log', '--format=%H', '--fixed-strings', `--grep=${needle}`, ref], {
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
): Promise<{ parent: string | null; pages: CommitPageResult[]; sources: CommitSourceResult[] }> {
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
  const sourceEntries = (await listTree(cwd, commit, ['sources'])).filter(entry => entry.type === 'blob' && /^sources\/[^/]+\.json$/.test(entry.path))
  const parentSourceEntries = parent === null ? [] : (await listTree(cwd, parent, ['sources'])).filter(entry => entry.type === 'blob' && /^sources\/[^/]+\.json$/.test(entry.path))
  const parentSourceByPath = new Map(parentSourceEntries.map(entry => [entry.path, entry.oid] as const))
  const changedSources = sourceEntries.filter(entry => parentSourceByPath.get(entry.path) !== entry.oid)
  const changedSourceBlobs = await readBlobs(cwd, changedSources.map(entry => entry.oid))
  const sources: CommitSourceResult[] = []
  for (const entry of changedSources) {
    const bytes = changedSourceBlobs.get(entry.oid)
    if (bytes === undefined) throw new WikiError('WIKI_STORE_CORRUPT', `missing source blob for ${entry.path}`)
    const sourceId = entry.path.slice('sources/'.length, -'.json'.length)
    const parsed = parseSourceRecord(sourceId, bytes.toString('utf8'))
    if (parsed.record === undefined) throw new WikiError('WIKI_STORE_CORRUPT', parsed.error ?? `invalid source record ${sourceId}`)
    sources.push({ sourceId, path: entry.path, revision: entry.oid, rawPath: parsed.record.rawPath })
  }
  sources.sort((left, right) => left.sourceId.localeCompare(right.sourceId))
  return { parent, pages, sources }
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

const SOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

interface PreparedSource {
  readonly sourceId: string
  readonly path: string
  readonly record: Record<string, unknown>
  readonly recordJson: string
  readonly rawPath: string | null
  readonly rawContent: string | null
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCreateSourceOperation(value: unknown): value is CommitOperationInput {
  return isJsonObject(value) && value['op'] === 'createSource'
}

function prepareSources(operations: readonly CommitOperationInput[], snapshot: RepoSnapshot): PreparedSource[] {
  const prepared: PreparedSource[] = []
  const sourceIds = new Set<string>()
  const rawPaths = new Set<string>()
  for (const operation of operations) {
    const sourceId = typeof operation.sourceId === 'string' ? operation.sourceId.trim() : ''
    if (!SOURCE_ID_PATTERN.test(sourceId)) {
      throw new WikiError('WIKI_INVALID_OPERATION', 'createSource.sourceId must be 1-128 letters, digits, dots, underscores or hyphens, starting with a letter or digit')
    }
    if (sourceIds.has(sourceId)) throw new WikiError('WIKI_INVALID_OPERATION', `duplicate sourceId in batch: ${sourceId}`)
    sourceIds.add(sourceId)
    const path = `sources/${sourceId}.json`
    if (snapshot.treePaths.has(path) || snapshot.sources.has(sourceId) || snapshot.sourceErrors.has(sourceId)) {
      throw new WikiError('WIKI_INVALID_OPERATION', `source already exists at HEAD and is immutable: ${sourceId}`)
    }
    if (!isJsonObject(operation.record)) throw new WikiError('WIKI_INVALID_OPERATION', 'createSource.record must be a JSON object')
    const record = operation.record
    if (record['sourceId'] !== undefined && record['sourceId'] !== sourceId) {
      throw new WikiError('WIKI_INVALID_OPERATION', `createSource.record.sourceId must match createSource.sourceId: ${sourceId}`)
    }
    let rawPath: string | null = null
    const rawValue = record['rawPath'] ?? record['raw']
    if (rawValue !== undefined && rawValue !== null) {
      if (typeof rawValue !== 'string' || rawValue.trim() === '') throw new WikiError('WIKI_INVALID_OPERATION', 'createSource.record.rawPath must be a non-empty relative path under raw/')
      const normalized = normalizeRepoPath(rawValue)
      if (!normalized.ok || !normalized.path.startsWith('raw/')) throw new WikiError('WIKI_INVALID_OPERATION', 'createSource.record.rawPath must be a relative path under raw/')
      rawPath = normalized.path
    }
    let rawContent: string | null = null
    if (operation.rawContent !== undefined) {
      if (typeof operation.rawContent !== 'string') throw new WikiError('WIKI_INVALID_OPERATION', 'createSource.rawContent must be a string')
      if (rawPath === null) throw new WikiError('WIKI_INVALID_OPERATION', 'createSource.rawContent requires createSource.record.rawPath')
      rawContent = operation.rawContent
    }
    if (rawPath !== null) {
      if (rawContent === null) {
        if (!snapshot.treePaths.has(rawPath) && !rawPaths.has(rawPath)) throw new WikiError('WIKI_SOURCE_UNAVAILABLE', `raw snapshot is missing from HEAD and no rawContent was provided: ${rawPath}`)
      } else {
        if (snapshot.treePaths.has(rawPath)) throw new WikiError('WIKI_INVALID_OPERATION', `raw snapshot path already exists and is immutable: ${rawPath}`)
        if (rawPaths.has(rawPath)) throw new WikiError('WIKI_INVALID_OPERATION', `duplicate raw snapshot path in batch: ${rawPath}`)
        rawPaths.add(rawPath)
      }
    }
    let recordJson: string
    try { recordJson = `${JSON.stringify(record, null, 2)}\n` } catch (error: unknown) {
      throw new WikiError('WIKI_INVALID_OPERATION', `createSource.record must be JSON-serializable: ${errorMessage(error)}`)
    }
    prepared.push({ sourceId, path, record, recordJson, rawPath, rawContent })
  }
  return prepared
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
      throw new WikiError('WIKI_INVALID_OPERATION', `operations[${String(index)}].op must be create, revise, archive, restore, or createSource`)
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
  /** Refresh prompt/overview caches after a pre-commit fast-forward moved local refs. */
  readonly onRemoteAdvanced?: () => Promise<void> | void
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
  if (!Array.isArray(input.operations) || input.operations.length === 0 || input.operations.length > MAX_WIKI_COMMIT_OPERATIONS) {
    const count = Array.isArray(input.operations) ? input.operations.length : 'non-array'
    throw new WikiError('WIKI_INVALID_OPERATION', `operations must be a non-empty array of at most ${String(MAX_WIKI_COMMIT_OPERATIONS)} entries (received ${String(count)})`)
  }
  if (input.note !== undefined && typeof input.note !== 'string') throw new WikiError('WIKI_INVALID_INPUT', 'note must be a string')
  if (input.createBranch !== undefined && typeof input.createBranch !== 'boolean') throw new WikiError('WIKI_INVALID_INPUT', 'createBranch must be a boolean')
  if (input.branch !== undefined && typeof input.branch !== 'string') throw new WikiError('WIKI_INVALID_INPUT', 'branch must be a string')
  const note = normalizeCommitNote(input.note)
  if (typeof ctx.sessionId !== 'string' || ctx.sessionId.trim() === '' || /[\r\n]/.test(ctx.sessionId)) {
    throw new WikiError('WIKI_ACTOR_REQUIRED', 'wiki_commit requires an active calling Session')
  }
  let record = await ctx.manager.requireRecord(ctx.repoId)
  const cwd = record.localPath
  const signalOption = signal === undefined ? {} : { signal }
  const availableBranches = await listLocalBranches(cwd, signal)
  const requestedBranch = input.branch === undefined ? undefined : await validateBranchName(cwd, input.branch, signal)
  const createBranch = input.createBranch === true
  if (createBranch && requestedBranch === undefined) {
    throw new WikiError('WIKI_BRANCH_REQUIRED', `createBranch requires an explicit branch argument; available branches: ${availableBranches.length === 0 ? '(none)' : availableBranches.join(', ')}`, {
      details: { defaultBranch: record.branch, availableBranches: [...availableBranches] },
    })
  }
  const targetBranch = requestedBranch ?? record.branch
  const exists = availableBranches.includes(targetBranch)
  const checkedOut = await currentBranch(cwd, signalOption)
  const isCheckedOut = exists && checkedOut === targetBranch

  // Only the checked-out branch touches the worktree, so only it runs the
  // crash-safe reconciliation flow that existed before multi-branch support.
  if (isCheckedOut) {
    await reconcileBeforeWrite({ manager: ctx.manager, search: ctx.search }, ctx.repoId, targetBranch, signal)
    record = await ctx.manager.requireRecord(ctx.repoId)
  }

  // Every wiki_commit first checks origin for the branch it will build on.
  // Fast-forward the target (or the default branch when creating a new one)
  // before reading HEAD, so the snapshot, baseRevision checks and parent
  // commit all use the new remote HEAD. Unsafe fetches/histories throw and
  // nothing is written; a missing origin is a no-op.
  if (exists) {
    const synced = await syncRemoteBranch({ manager: ctx.manager, search: ctx.search }, ctx.repoId, targetBranch, {
      strict: true, ...(signal === undefined ? {} : { signal }),
    })
    if (synced.changed) await ctx.onRemoteAdvanced?.()
  } else if (createBranch && targetBranch !== record.branch) {
    const synced = await syncRemoteBranch({ manager: ctx.manager, search: ctx.search }, ctx.repoId, record.branch, {
      strict: true, ...(signal === undefined ? {} : { signal }),
    })
    if (synced.changed) await ctx.onRemoteAdvanced?.()
    const remoteTarget = await remoteBranchCommit(cwd, targetBranch, signal)
    if (remoteTarget !== undefined) {
      throw new WikiError(
        'WIKI_REMOTE_DIVERGED',
        `local branch ${targetBranch} does not exist but origin/${targetBranch} does; refusing to create a diverging local branch; nothing was committed`,
        { details: { repoId: ctx.repoId, branch: targetBranch, remoteHead: remoteTarget } },
      )
    }
  }
  record = await ctx.manager.requireRecord(ctx.repoId)
  const fingerprint = branchRequestFingerprint(input.operations, note, targetBranch)
  const legacyFingerprint = legacyRequestFingerprint(input.operations, note)

  let head: string
  let createdBranch = false
  if (exists) {
    const existingHead = await branchCommit(cwd, targetBranch, signal)
    if (existingHead === undefined) throw branchNotFoundError(targetBranch, record.branch, availableBranches)
    head = existingHead
    const legacyReplayForNoBranch = async (): Promise<{ candidate: { commit: string; info: CommitInfo }; branch: string } | undefined> => {
      // An old caller never sent branch and now resolves to a changed default.
      // Its legacy (branch-less, no Target-Branch trailer) request was frozen to
      // the recorded legacy branch by migration, so keep its retry behavior
      // consistent without letting new branch-scoped commits replay across branches.
      if (input.branch !== undefined || record.legacyFingerprintBranch === targetBranch) return undefined
      const legacyHead = await branchCommit(cwd, record.legacyFingerprintBranch, signal)
      if (legacyHead === undefined) return undefined
      const candidate = await findCommitByKey(cwd, key, legacyHead)
      if (candidate === undefined) return undefined
      const candidateTrailers = parseTrailers(candidate.info.message)
      if (candidateTrailers.targetBranch !== null || candidateTrailers.requestFingerprint !== legacyFingerprint) return undefined
      return { candidate, branch: record.legacyFingerprintBranch }
    }
    // Idempotent replay is checked before branch-exists and baseRevision errors
    // so a lost response (including a createBranch response) can be recovered.
    let replay = await findCommitByKey(cwd, key, head)
    let replayBranch = targetBranch
    if (replay !== undefined) {
      const trailers = parseTrailers(replay.info.message)
      const stored = trailers.requestFingerprint
      const matchesBranch = stored === fingerprint && (trailers.targetBranch === null || trailers.targetBranch === targetBranch)
      // Pre-multibranch commits had no branch in the fingerprint (and no
      // Target-Branch trailer). Accept their legacy formula only against the
      // frozen legacy branch recorded at migration time; if the default branch
      // later changes, that legacy branch does not move with it.
      const matchesLegacy = trailers.targetBranch === null && stored === legacyFingerprint
        && targetBranch === record.legacyFingerprintBranch
      if (!matchesBranch && !matchesLegacy) {
        const legacy = await legacyReplayForNoBranch()
        if (legacy === undefined) {
          throw new WikiError('WIKI_IDEMPOTENCY_MISMATCH', `idempotency key was already used for a different request: ${key}`)
        }
        replay = legacy.candidate
        replayBranch = legacy.branch
      }
    } else {
      const legacy = await legacyReplayForNoBranch()
      if (legacy !== undefined) {
        replay = legacy.candidate
        replayBranch = legacy.branch
      }
    }
    if (replay !== undefined) {
      const rebuilt = await replayResult(cwd, replay.commit, replay.info)
      let sync = syncForBranch(record, replayBranch)
      if (sync.state === 'pending' && record.autoPush) {
        try { sync = await ctx.manager.pushNow(ctx.repoId, replayBranch, signal) } catch { sync = syncForBranch(await ctx.manager.requireRecord(ctx.repoId), replayBranch) }
      }
      return {
        repoId: ctx.repoId, branch: replayBranch, createdBranch: false, changeSetId: replay.commit, parentChangeSetId: rebuilt.parent,
        head: replay.commit, replayed: true, pages: rebuilt.pages, sources: rebuilt.sources, sync,
        recovery: checkedOut === replayBranch ? record.recovery : null,
      }
    }
    if (createBranch) {
      throw new WikiError('WIKI_BRANCH_EXISTS', `branch "${targetBranch}" already exists; omit createBranch to commit to it; available branches: ${availableBranches.join(', ') || '(none)'}`, {
        details: { branch: targetBranch, defaultBranch: record.branch, availableBranches: [...availableBranches] },
      })
    }
  } else {
    if (!createBranch) throw branchNotFoundError(targetBranch, record.branch, availableBranches)
    if (targetBranch === record.branch) throw branchNotFoundError(record.branch, record.branch, availableBranches)
    const defaultHead = await branchCommit(cwd, record.branch, signal)
    if (defaultHead === undefined) throw branchNotFoundError(record.branch, record.branch, availableBranches)
    head = defaultHead
    createdBranch = true
  }

  if (isCheckedOut) {
    const status = await worktreeStatus(cwd, signal)
    if (!status.clean) {
      throw new WikiError('WIKI_WORKTREE_DIRTY', `worktree has uncommitted changes; refusing to overwrite: ${status.changes.slice(0, 5).join('; ')}`)
    }
  }
  const snapshot = await loadSnapshot(ctx.manager, ctx.repoId, head, signal)
  const operationList = input.operations as unknown[]
  const sourceOperations = operationList.filter(isCreateSourceOperation)
  const pageOperations = operationList.filter(value => !isCreateSourceOperation(value)) as CommitOperationInput[]
  const preparedSources = prepareSources(sourceOperations, snapshot)
  let pageSnapshot = snapshot
  if (preparedSources.length > 0) {
    const sources = new Map(snapshot.sources)
    for (const source of preparedSources) sources.set(source.sourceId, { sourceId: source.sourceId, data: source.record, rawPath: source.rawPath })
    pageSnapshot = { ...snapshot, sources }
  }
  const prepared = preparePages(pageOperations, pageSnapshot)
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
    const sourceResults: CommitSourceResult[] = []
    for (const source of preparedSources) {
      const recordHash = await runGit(['hash-object', '-w', '--stdin'], { cwd, input: source.recordJson, ...signalOption })
      const recordBlob = recordHash.stdout.toString('utf8').trim()
      await runGit(['update-index', '--add', '--cacheinfo', '100644', recordBlob, source.path], { cwd, env: indexEnv, ...signalOption })
      if (source.rawContent !== null && source.rawPath !== null) {
        const rawHash = await runGit(['hash-object', '-w', '--stdin'], { cwd, input: source.rawContent, ...signalOption })
        const rawBlob = rawHash.stdout.toString('utf8').trim()
        await runGit(['update-index', '--add', '--cacheinfo', '100644', rawBlob, source.rawPath], { cwd, env: indexEnv, ...signalOption })
      }
      sourceResults.push({ sourceId: source.sourceId, path: source.path, revision: recordBlob, rawPath: source.rawPath })
    }
    sourceResults.sort((left, right) => left.sourceId.localeCompare(right.sourceId))
    const tree = (await runGit(['write-tree'], { cwd, env: indexEnv, ...signalOption })).stdout.toString('utf8').trim()
    const counts = new Map<CommitAction, number>()
    for (const page of prepared) counts.set(page.action, (counts.get(page.action) ?? 0) + 1)
    const summaryParts = (['create', 'revise', 'archive', 'restore'] as const)
      .filter(action => (counts.get(action) ?? 0) > 0)
      .map(action => `${action} ${String(counts.get(action))}`)
    if (preparedSources.length > 0) summaryParts.push(`createSource ${String(preparedSources.length)}`)
    const summary = summaryParts.join(', ')
    const lines = [`wiki: ${summary}`, '']
    if (note !== undefined && note !== '') lines.push(note, '')
    lines.push(`Actor-Session: ${ctx.sessionId}`, `Idempotency-Key: ${key}`, `Request-Fingerprint: ${fingerprint}`, `Target-Branch: ${targetBranch}`)
    const message = `${lines.join('\n')}\n`
    await writeFile(messageFile, message, 'utf8')
    const commitOutput = await runGit([
      'commit-tree', tree, '-p', head, '-F', messageFile,
    ], { cwd, ...signalOption })
    const newCommit = commitOutput.stdout.toString('utf8').trim()
    // Only the checked-out branch needs a persisted worktree reconciliation pair;
    // another branch is updated purely through its ref with no checkout/reset.
    if (isCheckedOut) {
      await ctx.manager.setPendingReconcile(ctx.repoId, { oldHead: head, newHead: newCommit })
    }
    await hooks.beforeUpdateRef?.({ oldHead: head, newHead: newCommit })
    // expected-old CAS on refs/heads/<target>; an empty old value means "must not exist yet".
    const update = await runGit(['update-ref', '-m', `wiki_commit ${key.slice(0, 40)}`, `refs/heads/${targetBranch}`, newCommit, exists ? head : ''], {
      cwd, allowNonZero: true, ...signalOption,
    })
    if (update.code !== 0) {
      if (isCheckedOut) {
        try { await ctx.manager.setPendingReconcile(ctx.repoId, null) } catch { /* leave recovery details to the thrown error */ }
      }
      const after = await branchCommit(cwd, targetBranch, signal)
      const moved = exists ? after !== head : after !== undefined
      if (moved) {
        throw new WikiError('WIKI_REF_CONFLICT', `branch ${targetBranch} moved concurrently from ${exists ? head : '(absent)'} to ${after ?? '(deleted)'}; re-read and retry`)
      }
      throw new WikiError('WIKI_GIT_FAILED', `cannot update branch ${targetBranch} atomically: ${update.stderr.trim()}`)
    }
    // A hook throwing here simulates a process crash right after the ref switch (pending pair remains for a checked-out branch).
    await hooks.afterUpdateRef?.({ oldHead: head, newHead: newCommit })
    const commitPages: CommitPageResult[] = results.map(({ page, revision }) => ({
      pageId: page.pageId, path: page.path, revision, title: page.meta.title, status: page.meta.status,
      ...(page.meta.kind === undefined ? {} : { kind: page.meta.kind }), action: page.action,
    })).sort((left, right) => left.path.localeCompare(right.path))

    // The target ref now points at the complete new commit. Safe worktree/cache
    // reconciliation failures are recorded, never reported as commit failure.
    let recovery: string | null = null
    if (isCheckedOut) {
      try {
        recovery = await finishCommitReconcile(
          { manager: ctx.manager, search: ctx.search }, ctx.repoId, targetBranch, head, newCommit, signal, hooks.beforeWorktreeSync,
        )
      } catch (error: unknown) {
        recovery = `post-commit reconciliation failed: ${errorMessage(error)}`
      }
    } else {
      // A non-checked-out branch has no worktree or index to advance. Refresh
      // only its derived cache; a failure leaves a stale cache that rebuilds later.
      try {
        await ctx.search.ensureFresh(ctx.repoId, targetBranch, signal)
      } catch (error: unknown) {
        recovery = `cache rebuild failed: ${errorMessage(error)}`
      }
    }
    let sync: SyncState
    try { sync = await ctx.manager.afterCommit(ctx.repoId, targetBranch, signal) } catch {
      sync = { state: 'pending', lastError: 'sync state update failed', lastErrorCode: 'WIKI_GIT_FAILED', lastAttemptAt: new Date().toISOString(), commitsAhead: syncForBranch(record, targetBranch).commitsAhead + 1 }
    }
    return {
      repoId: ctx.repoId, branch: targetBranch, createdBranch, changeSetId: newCommit, parentChangeSetId: head, head: newCommit,
      replayed: false, pages: commitPages, sources: sourceResults, sync, recovery,
    }
  } finally {
    await rm(temporaryIndex, { force: true }).catch(() => undefined)
    await rm(messageFile, { force: true }).catch(() => undefined)
  }
}
