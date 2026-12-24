/**
 * Read-only Wiki operations on top of the Git snapshot plus lint and page
 * browsing. The search cache is the only derived data this service touches.
 * @module @trisetide/vicissitude-plume/wiki/service
 */

import { WikiError, errorMessage } from '../errors.ts'
import type { RepoManager } from '../repo/manager.ts'
import { resolveBranch } from '../repo/branches.ts'
import { commitInfo, listTree, readObject, parseTrailers } from '../repo/gitRepo.ts'
import { runGit } from '../repo/git.ts'
import { parseLinks, parsePage, type WikiPage } from './pages.ts'
import { loadSnapshot, resolveRawPath, type RepoSnapshot } from './snapshot.ts'
import type { SearchInput, SearchResponse, SearchService } from './search.ts'

export interface ReadInput {
  readonly ref?: unknown
  readonly revision?: unknown
  readonly offset?: unknown
  readonly limit?: unknown
  readonly branch?: unknown
}

export interface HistoryInput {
  readonly pageId?: unknown
  readonly limit?: unknown
  readonly offset?: unknown
  readonly branch?: unknown
}

export interface PageSummary {
  readonly pageId: string
  readonly path: string
  readonly title: string
  readonly kind: string | null
  readonly status: string
  readonly revision: string
  readonly aliases: readonly string[]
  readonly sources: readonly string[]
}

function clampInteger(value: unknown, fallback: number, min: number, max: number, name: string): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new WikiError('WIKI_INVALID_INPUT', `${name} must be an integer from ${String(min)} to ${String(max)}`)
  }
  return value
}

function pageLinks(snapshot: RepoSnapshot, page: WikiPage): {
  readonly links: { pageId: string; label: string; exists: boolean; title: string | null; status: string | null }[]
  readonly backlinks: { pageId: string; title: string; path: string; label: string }[]
  readonly invalidLinks: readonly string[]
} {
  const parsed = parseLinks(page.body)
  const links = parsed.links.map(link => {
    const target = snapshot.byId.get(link.pageId)
    return {
      pageId: link.pageId, label: link.label, exists: target !== undefined,
      title: target?.meta.title ?? null, status: target?.meta.status ?? null,
    }
  })
  const backlinks: { pageId: string; title: string; path: string; label: string }[] = []
  for (const candidate of snapshot.pages) {
    if (candidate.meta.pageId === page.meta.pageId) continue
    for (const link of parseLinks(candidate.body).links) {
      if (link.pageId === page.meta.pageId) {
        backlinks.push({ pageId: candidate.meta.pageId, title: candidate.meta.title, path: candidate.path, label: link.label })
      }
    }
  }
  return { links, backlinks, invalidLinks: parsed.invalid }
}

/** Read the optional wiki_commit note from a plugin-created commit message. */
function commitNote(message: string): string | null {
  const trailers = parseTrailers(message)
  if (trailers.actorSession === null && trailers.idempotencyKey === null) return null
  const lines = message.replace(/\r\n/g, '\n').split('\n')
  let trailerStart = lines.length
  while (trailerStart > 0 && (lines[trailerStart - 1] ?? '').trim() === '') trailerStart -= 1
  while (trailerStart > 0 && /^(?:Actor-Session|Idempotency-Key|Request-Fingerprint|Target-Branch):/.test(lines[trailerStart - 1] ?? '')) trailerStart -= 1
  let noteStart = 1
  while (noteStart < trailerStart && (lines[noteStart] ?? '').trim() === '') noteStart += 1
  let noteEnd = trailerStart
  while (noteEnd > noteStart && (lines[noteEnd - 1] ?? '').trim() === '') noteEnd -= 1
  const note = lines.slice(noteStart, noteEnd).join('\n').trim()
  return note === '' ? null : note
}

/** Wiki read/history/lint/list facade. */
export class WikiService {
  constructor(private readonly manager: RepoManager, private readonly searchService: SearchService) {}

  search(repoId: string, input: SearchInput, signal?: AbortSignal): Promise<SearchResponse> {
    return this.searchService.search(repoId, input, signal)
  }

  async listPages(repoId: string, includeArchived = false, branch?: unknown, signal?: AbortSignal): Promise<{ repoId: string; branch: string; head: string; availableBranches: string[]; pages: PageSummary[] }> {
    const resolved = await resolveBranch(this.manager, repoId, branch, signal)
    const snapshot = await loadSnapshot(this.manager, repoId, resolved.head, signal)
    const pages = snapshot.pages.filter(page => includeArchived || page.meta.status === 'active').map(page => ({
      pageId: page.meta.pageId, path: page.path, title: page.meta.title, kind: page.meta.kind ?? null,
      status: page.meta.status, revision: page.blob, aliases: page.meta.aliases, sources: page.meta.sources,
    }))
    return { repoId, branch: resolved.branch, head: snapshot.head, availableBranches: [...resolved.availableBranches], pages }
  }

  private async readPageAtRevision(repoId: string, page: WikiPage, revision: string, signal?: AbortSignal): Promise<{ page: WikiPage; revision: string }> {
    const record = await this.manager.requireRecord(repoId)
    const cwd = record.localPath
    const commitCheck = await runGit(['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], { cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }) })
    if (commitCheck.code === 0) {
      const commit = commitCheck.stdout.toString('utf8').trim()
      const entries = await listTree(cwd, commit, [page.path], signal)
      const entry = entries.find(candidate => candidate.path === page.path)
      if (entry === undefined) throw new WikiError('WIKI_REVISION_NOT_FOUND', `page has no blob at commit ${commit}`)
      const bytes = await readObject(cwd, entry.oid, signal)
      const parsed = parsePage(bytes.toString('utf8'), page.path, entry.oid)
      if (!parsed.ok) throw new WikiError('WIKI_STORE_CORRUPT', parsed.error)
      if (parsed.page.meta.pageId !== page.meta.pageId) throw new WikiError('WIKI_REVISION_NOT_FOUND', 'pageId at this revision does not match')
      return { page: parsed.page, revision: entry.oid }
    }
    const typeResult = await runGit(['cat-file', '-t', revision], { cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }) })
    if (typeResult.code !== 0 || typeResult.stdout.toString('utf8').trim() !== 'blob') {
      throw new WikiError('WIKI_REVISION_NOT_FOUND', `revision is not a known commit or blob: ${revision}`)
    }
    const bytes = await readObject(cwd, revision, signal)
    const parsed = parsePage(bytes.toString('utf8'), page.path, revision)
    if (!parsed.ok) throw new WikiError('WIKI_STORE_CORRUPT', parsed.error)
    if (parsed.page.meta.pageId !== page.meta.pageId) throw new WikiError('WIKI_REVISION_NOT_FOUND', 'blob pageId does not match')
    return { page: parsed.page, revision }
  }

  private async readSource(repoId: string, snapshot: RepoSnapshot, sourceId: string, input: ReadInput, signal?: AbortSignal) {
    const record = snapshot.sources.get(sourceId)
    if (record === undefined) {
      const detail = snapshot.sourceErrors.get(sourceId)
      throw new WikiError('WIKI_SOURCE_UNAVAILABLE', `source is missing or unreadable: ${sourceId}${detail === undefined ? '' : ` (${detail})`}`)
    }
    const rawPath = record.rawPath
    let content: string | undefined
    let totalChars = 0
    if (rawPath !== null) {
      const resolved = resolveRawPath(record, snapshot)
      if (resolved === undefined) throw new WikiError('WIKI_SOURCE_UNAVAILABLE', `raw snapshot is missing from HEAD: ${rawPath}`)
      const repoRecord = await this.manager.requireRecord(repoId)
      const entry = (await listTree(repoRecord.localPath, snapshot.head, [resolved], signal)).find(candidate => candidate.path === resolved)
      if (entry === undefined) throw new WikiError('WIKI_SOURCE_UNAVAILABLE', `raw snapshot is unreadable: ${rawPath}`)
      const bytes = await readObject(repoRecord.localPath, entry.oid, signal)
      totalChars = bytes.toString('utf8').length
      content = bytes.toString('utf8')
    }
    const offset = clampInteger(input.offset, 0, 0, Math.max(0, totalChars), 'offset')
    const limit = clampInteger(input.limit, 12_000, 1, 40_000, 'limit')
    const slice = content === undefined ? undefined : content.slice(offset, offset + limit)
    const truncated = content !== undefined && offset + limit < content.length
    return {
      kind: 'source' as const, sourceId, source: record.data, rawPath, rawAvailable: content !== undefined,
      ...(slice === undefined ? {} : { content: slice }),
      offset, totalChars, truncated, nextOffset: truncated ? offset + limit : null,
    }
  }

  /** Read a page or a source by id, with bounded body slicing and optional old revision. */
  async read(repoId: string, input: ReadInput, signal?: AbortSignal) {
    const ref = typeof input.ref === 'string' ? input.ref.trim() : ''
    if (ref === '') throw new WikiError('WIKI_INVALID_INPUT', 'ref is required (a pageId or sourceId)')
    const resolved = await resolveBranch(this.manager, repoId, input.branch, signal)
    const snapshot = await loadSnapshot(this.manager, repoId, resolved.head, signal)
    const page = snapshot.byId.get(ref)
    if (page !== undefined) {
      let selected = page
      let selectedRevision = page.blob
      let isCurrent = true
      if (typeof input.revision === 'string' && input.revision.trim() !== '') {
        const revision = input.revision.trim()
        const resolved = await this.readPageAtRevision(repoId, page, revision, signal)
        selected = resolved.page
        selectedRevision = resolved.revision
        isCurrent = resolved.revision === page.blob
      }
      const body = selected.body
      const offset = clampInteger(input.offset, 0, 0, body.length, 'offset')
      const limit = clampInteger(input.limit, 12_000, 1, 40_000, 'limit')
      const slice = body.slice(offset, offset + limit)
      const truncated = offset + limit < body.length
      const links = pageLinks(snapshot, selected)
      const sources = selected.meta.sources.map(sourceId => ({
        sourceId, available: snapshot.sources.has(sourceId),
        rawPath: snapshot.sources.get(sourceId)?.rawPath ?? null,
      }))
      const meta = selected.meta
      return {
        kind: 'page' as const, branch: resolved.branch, pageId: meta.pageId, title: meta.title, path: page.path,
        ...(meta.kind === undefined ? {} : { pageKind: meta.kind }), status: meta.status, aliases: meta.aliases,
        revision: selectedRevision, currentRevision: page.blob, isCurrent,
        body: slice, offset, totalChars: body.length, truncated, nextOffset: truncated ? offset + limit : null,
        links: links.links, backlinks: links.backlinks, invalidLinks: links.invalidLinks, sources,
      }
    }
    if (snapshot.sources.has(ref) || snapshot.sourceErrors.has(ref) || ref.startsWith('src_')) {
      const source = await this.readSource(repoId, snapshot, ref, input, signal)
      return { ...source, branch: resolved.branch }
    }
    throw new WikiError('WIKI_PAGE_NOT_FOUND', `page or source not found: ${ref}`)
  }

  /** Return the Git commit chain of one page with diff summaries and old revisions. */
  async history(repoId: string, input: HistoryInput, signal?: AbortSignal) {
    const pageId = typeof input.pageId === 'string' ? input.pageId.trim() : ''
    if (pageId === '') throw new WikiError('WIKI_INVALID_INPUT', 'pageId is required')
    const limit = clampInteger(input.limit, 20, 1, 50, 'limit')
    const offset = clampInteger(input.offset, 0, 0, 1_000_000, 'offset')
    const resolved = await resolveBranch(this.manager, repoId, input.branch, signal)
    const record = resolved.record
    const snapshot = await loadSnapshot(this.manager, repoId, resolved.head, signal)
    const page = snapshot.byId.get(pageId)
    if (page === undefined) throw new WikiError('WIKI_PAGE_NOT_FOUND', `page not found: ${pageId}`)
    const cwd = record.localPath
    const logResult = await runGit(['log', '--format=%H', snapshot.head, '--', page.path], { cwd, ...(signal === undefined ? {} : { signal }) })
    const commits = logResult.stdout.toString('utf8').split('\n').map(line => line.trim()).filter(line => line !== '')
    const slice = commits.slice(offset, offset + limit)
    const versions = []
    for (const commit of slice) {
      const info = await commitInfo(cwd, commit, signal)
      const blobResult = await runGit(['rev-parse', '--verify', '--quiet', `${commit}:${page.path}`], { cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }) })
      const revision = blobResult.code === 0 ? blobResult.stdout.toString('utf8').trim() : null
      const parent = info.parents[0] ?? null
      let previousRevision: string | null = null
      if (parent !== null) {
        const parentBlob = await runGit(['rev-parse', '--verify', '--quiet', `${parent}:${page.path}`], { cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }) })
        if (parentBlob.code === 0) previousRevision = parentBlob.stdout.toString('utf8').trim()
      }
      const diffResult = await runGit(['show', '--format=', '--no-color', '--unified=3', commit, '--', page.path], { cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }) })
      const diffText = diffResult.stdout.toString('utf8')
      const trailers = parseTrailers(info.message)
      versions.push({
        changeSetId: commit, revision, previousRevision, timestamp: info.timestamp, isoTime: info.isoTime,
        authorName: info.authorName, authorEmail: info.authorEmail, actorSession: trailers.actorSession,
        subject: info.message.split('\n')[0] ?? '',
        note: commitNote(info.message),
        diff: diffText.length > 6000 ? `${diffText.slice(0, 6000)}\n… (diff truncated)` : diffText,
        isCurrent: commit === snapshot.head,
      })
    }
    return { repoId, branch: resolved.branch, pageId, path: page.path, versions, total: commits.length, offset, limit, hasMore: offset + limit < commits.length }
  }

  /** Structural lint plus read-only advisory candidates. Never edits pages. */
  async lint(repoId: string, branch?: unknown, signal?: AbortSignal) {
    const resolved = await resolveBranch(this.manager, repoId, branch, signal)
    const snapshot = await loadSnapshot(this.manager, repoId, resolved.head, signal)
    const issues: { code: string; severity: 'error' | 'warning' | 'info'; pageId?: string; path?: string; message: string }[] = []
    const aliasOwners = new Map<string, { pageId: string; path: string }[]>()
    const indexPage = snapshot.byPath.get('wiki/index.md')
    const indexTargets = new Set<string>()
    if (indexPage !== undefined) {
      for (const link of parseLinks(indexPage.body).links) indexTargets.add(link.pageId)
    }
    for (const page of snapshot.pages) {
      const pageId = page.meta.pageId
      const parsed = parseLinks(page.body)
      for (const invalid of parsed.invalid) issues.push({ code: 'invalid_link', severity: 'error', pageId, path: page.path, message: `malformed wiki link: ${invalid}` })
      for (const link of parsed.links) {
        if (!snapshot.byId.has(link.pageId)) issues.push({ code: 'dangling_link', severity: 'error', pageId, path: page.path, message: `link target does not exist: ${link.pageId}` })
      }
      for (const sourceId of page.meta.sources) {
        const source = snapshot.sources.get(sourceId)
        if (source === undefined) {
          issues.push({ code: 'missing_source', severity: 'error', pageId, path: page.path, message: `source is missing or unreadable: ${sourceId}` })
        } else if (source.rawPath !== null && resolveRawPath(source, snapshot) === undefined) {
          issues.push({ code: 'missing_source', severity: 'error', pageId, path: page.path, message: `raw snapshot is missing: ${source.rawPath}` })
        }
      }
      for (const alias of page.meta.aliases) {
        const key = alias.trim().toLowerCase()
        const owners = aliasOwners.get(key) ?? []
        owners.push({ pageId, path: page.path })
        aliasOwners.set(key, owners)
      }
      if (page.path !== 'wiki/index.md' && page.meta.status === 'active' && indexPage !== undefined && !indexTargets.has(pageId)) {
        issues.push({ code: 'index_omission', severity: 'warning', pageId, path: page.path, message: 'active page is not linked from wiki/index.md' })
      }
    }
    if (indexPage === undefined) issues.push({ code: 'index_missing', severity: 'error', message: 'wiki/index.md is missing' })
    for (const [alias, owners] of aliasOwners) {
      if (owners.length > 1) issues.push({ code: 'duplicate_alias', severity: 'error', message: `alias is used on multiple pages: ${alias}`, pageId: owners[0]!.pageId, path: owners[0]!.path })
    }
    let indexInspection: Awaited<ReturnType<SearchService['inspectCache']>> | undefined
    try {
      indexInspection = await this.searchService.inspectCache(repoId, resolved.branch)
      if (!indexInspection.exists) issues.push({ code: 'fts_missing', severity: 'warning', message: 'search cache is missing and will be rebuilt on the next search' })
      else if (indexInspection.error !== undefined) issues.push({ code: 'cache_corrupt', severity: 'warning', message: `search cache is unreadable: ${indexInspection.error}` })
      else if (!indexInspection.fresh) issues.push({ code: 'cache_stale', severity: 'warning', message: 'search cache is stale and will be rebuilt on the next search' })
    } catch (error: unknown) {
      issues.push({ code: 'cache_unreadable', severity: 'warning', message: errorMessage(error) })
    }
    const titles = new Map<string, number>()
    for (const page of snapshot.pages) {
      const key = page.meta.title.trim().toLowerCase()
      titles.set(key, (titles.get(key) ?? 0) + 1)
    }
    const advisory: { code: string; pageId?: string; path?: string; message: string }[] = []
    for (const page of snapshot.pages) {
      if (page.meta.status === 'active' && page.meta.sources.length === 0 && page.path !== 'wiki/index.md') {
        advisory.push({ code: 'no_sources', pageId: page.meta.pageId, path: page.path, message: 'active page has no source reference' })
      }
      if ((titles.get(page.meta.title.trim().toLowerCase()) ?? 0) > 1) {
        advisory.push({ code: 'duplicate_title', pageId: page.meta.pageId, path: page.path, message: `another page shares the title: ${page.meta.title}` })
      }
      if (page.body.trim() === '') advisory.push({ code: 'empty_body', pageId: page.meta.pageId, path: page.path, message: 'page body is empty' })
    }
    const counts: Record<string, number> = {}
    for (const issue of issues) counts[issue.code] = (counts[issue.code] ?? 0) + 1
    return {
      repoId, branch: resolved.branch, head: snapshot.head,
      availableBranches: [...resolved.availableBranches], ok: issues.every(issue => issue.severity !== 'error'),
      issues, advisory, counts,
      index: indexInspection === undefined ? null : { exists: indexInspection.exists, fresh: indexInspection.fresh, pages: indexInspection.pages, builtAt: indexInspection.builtAt },
      pageCount: snapshot.pages.length, sourceCount: snapshot.sources.size,
    }
  }
}
