/**
 * Per-repository derived search cache: .cache/llm-wiki/search.sqlite.
 * Each local branch keeps its own database: the repository default branch
 * keeps the legacy `.cache/llm-wiki/search.sqlite` path and other branches
 * live under `.cache/llm-wiki/branches/<slug>-<hash>/search.sqlite`, so one
 * branch's snapshot never answers another branch's search.
 * The database is disposable and rebuilt from the target branch HEAD
 * Markdown whenever it is missing, corrupt, or behind that branch's HEAD.
 * Failures report `index degraded` rather than an empty Wiki.
 * @module @trisetide/vicissitude-plume/wiki/search
 */

import { createHash } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { WikiError, errorMessage } from '../errors.ts'
import type { RepositoryRecord } from '../types.ts'
import type { RepoManager } from '../repo/manager.ts'
import { resolveBranch } from '../repo/branches.ts'
import { runGit } from '../repo/git.ts'
import { excerptBody } from './pages.ts'
import { loadSnapshot } from './snapshot.ts'

export interface SearchInput {
  readonly query: string
  readonly kind?: string
  readonly includeArchived?: boolean
  readonly limit?: number
  readonly after?: string
  readonly before?: string
  /** Target local branch; omitted uses the repository default branch. */
  readonly branch?: string
}

export interface SearchItem {
  readonly pageId: string
  readonly title: string
  readonly path: string
  readonly revision: string
  readonly kind: string | null
  readonly status: string
  readonly aliases: readonly string[]
  readonly snippet: string
  readonly matches: readonly string[]
  readonly score: number
}

export interface SearchResponse {
  readonly repoId: string
  readonly branch: string
  readonly head: string
  readonly query: string
  readonly items: readonly SearchItem[]
  readonly total: number
  readonly index: { readonly status: 'fresh' | 'rebuilt' }
}

export interface CacheInspection {
  readonly branch: string
  readonly exists: boolean
  readonly fresh: boolean
  readonly head: string | null
  readonly builtAt: string | null
  readonly pages: number
  readonly error?: string
}

interface PageRow {
  readonly page_id: string
  readonly path: string
  readonly blob: string
  readonly title: string
  readonly kind: string | null
  readonly status: string
  readonly aliases: string
  readonly sources: string
  readonly body: string
}

const CACHE_SCHEMA = [
  'CREATE TABLE index_meta (head TEXT NOT NULL, built_at TEXT NOT NULL, status TEXT NOT NULL, pages INTEGER NOT NULL)',
  'CREATE TABLE pages (page_id TEXT PRIMARY KEY, path TEXT NOT NULL, blob TEXT NOT NULL, title TEXT NOT NULL, kind TEXT, status TEXT NOT NULL, aliases TEXT NOT NULL, sources TEXT NOT NULL, body TEXT NOT NULL)',
  'CREATE VIRTUAL TABLE page_fts USING fts5(page_id UNINDEXED, title, aliases, body, tokenize=\'trigram\')',
  'CREATE INDEX pages_status_idx ON pages(status)',
]

const SELECT_COLUMNS = 'p.page_id, p.path, p.blob, p.title, p.kind, p.status, p.aliases, p.sources, p.body'

/** Locate the cache directory of a working tree. */
export function cacheDirFor(localPath: string): string {
  return join(localPath, '.cache', 'llm-wiki')
}

/** Cache file for one branch: the default branch keeps the legacy path. */
export function searchCachePath(localPath: string, branch: string, defaultBranch: string): string {
  if (branch === defaultBranch) return join(cacheDirFor(localPath), 'search.sqlite')
  const slug = branch.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '_').slice(0, 40) || 'branch'
  const hash = createHash('sha256').update(branch).digest('hex').slice(0, 12)
  return join(cacheDirFor(localPath), 'branches', `${slug}-${hash}`, 'search.sqlite')
}

function parseTime(value: string | undefined, name: string): number | undefined {
  if (value === undefined || value.trim() === '') return undefined
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new WikiError('WIKI_INVALID_INPUT', `${name} must be an ISO 8601 date`)
  return parsed
}

function readMeta(dbPath: string): { head: string; builtAt: string; pages: number } | undefined {
  const db = new DatabaseSync(dbPath)
  try {
    const row = db.prepare('SELECT head, built_at, pages FROM index_meta WHERE status = ? LIMIT 1').get('ready') as
      | { head?: unknown; built_at?: unknown; pages?: unknown }
      | undefined
    if (row === undefined || typeof row.head !== 'string' || typeof row.built_at !== 'string' || typeof row.pages !== 'number') return undefined
    return { head: row.head, builtAt: row.built_at, pages: row.pages }
  } finally {
    db.close()
  }
}

function removeCacheFiles(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix, { force: true })
    } catch { /* best effort */ }
  }
}

/** Search cache service. */
export class SearchService {
  constructor(private readonly manager: RepoManager) {}

  private async rebuild(repoId: string, head: string, dbPath: string, signal?: AbortSignal): Promise<void> {
    let snapshot
    try {
      snapshot = await loadSnapshot(this.manager, repoId, head, signal)
    } catch (error: unknown) {
      if (error instanceof WikiError && error.code === 'WIKI_REPO_UNAVAILABLE') throw error
      throw new WikiError('WIKI_INDEX_DEGRADED', `index degraded: cannot read branch HEAD Markdown: ${errorMessage(error)}`)
    }
    await mkdir(dirname(dbPath), { recursive: true })
    const temporary = `${dbPath}.${String(process.pid)}.${Date.now().toString(36)}.tmp`
    let db: DatabaseSync | undefined
    try {
      await rm(temporary, { force: true }).catch(() => undefined)
      db = new DatabaseSync(temporary)
      db.exec('BEGIN')
      for (const statement of CACHE_SCHEMA) db.exec(statement)
      const insertPage = db.prepare('INSERT INTO pages (page_id, path, blob, title, kind, status, aliases, sources, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      const insertFts = db.prepare('INSERT INTO page_fts (page_id, title, aliases, body) VALUES (?, ?, ?, ?)')
      for (const page of snapshot.pages) {
        const aliases = JSON.stringify(page.meta.aliases)
        const sources = JSON.stringify(page.meta.sources)
        insertPage.run(page.meta.pageId, page.path, page.blob, page.meta.title, page.meta.kind ?? null, page.meta.status, aliases, sources, page.body)
        insertFts.run(page.meta.pageId, page.meta.title, page.meta.aliases.join(' '), page.body)
      }
      db.prepare('INSERT INTO index_meta (head, built_at, status, pages) VALUES (?, ?, ?, ?)').run(head, new Date().toISOString(), 'ready', snapshot.pages.length)
      db.exec('COMMIT')
      db.close()
      db = undefined
      removeCacheFiles(dbPath)
      for (let attempt = 0; ; attempt += 1) {
        try {
          await rename(temporary, dbPath)
          break
        } catch (error: unknown) {
          const code = (error as NodeJS.ErrnoException).code
          if ((code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') || attempt >= 4) throw error
          await new Promise<void>((resolve) => { setTimeout(resolve, 25 * (attempt + 1)) })
        }
      }
    } catch (error: unknown) {
      try { db?.close() } catch { /* ignore */ }
      await rm(temporary, { force: true }).catch(() => undefined)
      removeCacheFiles(temporary)
      if (error instanceof WikiError) throw error
      throw new WikiError('WIKI_INDEX_DEGRADED', `index degraded: cannot rebuild search cache: ${errorMessage(error)}`)
    }
  }

  private async ensureFreshAt(
    repoId: string, record: RepositoryRecord, branch: string, head: string, signal?: AbortSignal,
  ): Promise<{ branch: string; head: string; status: 'fresh' | 'rebuilt'; builtAt: string; pages: number }> {
    const dbPath = searchCachePath(record.localPath, branch, record.branch)
    let exists = false
    try { exists = (await stat(dbPath)).isFile() } catch { exists = false }
    if (exists) {
      try {
        const meta = readMeta(dbPath)
        if (meta !== undefined && meta.head === head) {
          return { branch, head, status: 'fresh', builtAt: meta.builtAt, pages: meta.pages }
        }
      } catch {
        removeCacheFiles(dbPath)
      }
    }
    await this.rebuild(repoId, head, dbPath, signal)
    const meta = readMeta(dbPath)
    return { branch, head, status: 'rebuilt', builtAt: meta?.builtAt ?? new Date().toISOString(), pages: meta?.pages ?? 0 }
  }

  /** Ensure one branch's cache is at that branch's HEAD; omitted branch uses the default branch. */
  async ensureFresh(repoId: string, branch?: string, signal?: AbortSignal): Promise<{ branch: string; head: string; status: 'fresh' | 'rebuilt'; builtAt: string; pages: number }> {
    const resolved = await resolveBranch(this.manager, repoId, branch, signal)
    return await this.ensureFreshAt(repoId, resolved.record, resolved.branch, resolved.head, signal)
  }

  /** Non-mutating cache inspection for lint and views, scoped to one branch. */
  async inspectCache(repoId: string, branch?: string, signal?: AbortSignal): Promise<CacheInspection> {
    let branchName = typeof branch === 'string' ? branch : ''
    try {
      const resolved = await resolveBranch(this.manager, repoId, branch, signal)
      branchName = resolved.branch
      const dbPath = searchCachePath(resolved.record.localPath, resolved.branch, resolved.record.branch)
      let exists = false
      try { exists = (await stat(dbPath)).isFile() } catch { exists = false }
      if (!exists) return { branch: branchName, exists: false, fresh: false, head: null, builtAt: null, pages: 0 }
      try {
        const meta = readMeta(dbPath)
        if (meta === undefined) return { branch: branchName, exists: true, fresh: false, head: null, builtAt: null, pages: 0, error: 'index metadata is unreadable' }
        return { branch: branchName, exists: true, fresh: meta.head === resolved.head, head: meta.head, builtAt: meta.builtAt, pages: meta.pages }
      } catch (error: unknown) {
        return { branch: branchName, exists: true, fresh: false, head: null, builtAt: null, pages: 0, error: errorMessage(error) }
      }
    } catch (error: unknown) {
      return { branch: branchName, exists: false, fresh: false, head: null, builtAt: null, pages: 0, error: errorMessage(error) }
    }
  }

  private async queryCandidates(dbPath: string, query: string, terms: readonly string[]): Promise<PageRow[]> {
    const db = new DatabaseSync(dbPath)
    try {
      const longTerms = terms.filter(term => term.length >= 3)
      if (longTerms.length > 0) {
        const expression = longTerms.map(term => `"${term.replace(/"/g, '""')}"`).join(' AND ')
        const rows = db.prepare(
          `SELECT ${SELECT_COLUMNS} FROM page_fts JOIN pages p ON p.page_id = page_fts.page_id WHERE page_fts MATCH ? ORDER BY rank LIMIT 400`,
        ).all(expression) as unknown as PageRow[]
        return rows
      }
      const pattern = `%${query.replace(/[\\%_]/g, match => `\\${match}`)}%`
      return db.prepare(
        `SELECT ${SELECT_COLUMNS} FROM pages p WHERE p.title LIKE ? ESCAPE '\\' OR p.aliases LIKE ? ESCAPE '\\' OR p.body LIKE ? ESCAPE '\\' LIMIT 400`,
      ).all(pattern, pattern, pattern) as unknown as PageRow[]
    } finally {
      db.close()
    }
  }

  private async queryLikeFallback(dbPath: string, query: string): Promise<PageRow[]> {
    const db = new DatabaseSync(dbPath)
    try {
      const pattern = `%${query.replace(/[\\%_]/g, match => `\\${match}`)}%`
      return db.prepare(
        `SELECT ${SELECT_COLUMNS} FROM pages p WHERE p.title LIKE ? ESCAPE '\\' OR p.aliases LIKE ? ESCAPE '\\' OR p.body LIKE ? ESCAPE '\\' LIMIT 400`,
      ).all(pattern, pattern, pattern) as unknown as PageRow[]
    } finally {
      db.close()
    }
  }

  private async lastModified(cwd: string, ref: string, path: string, signal?: AbortSignal): Promise<number | undefined> {
    try {
      const result = await runGit(['log', '-1', '--format=%ct', ref, '--', path], {
        cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }),
      })
      const output = result.stdout.toString('utf8')
      const value = Number(output.trim())
      return Number.isFinite(value) && output.trim() !== '' ? value : undefined
    } catch {
      return undefined
    }
  }

  /** Search the target branch HEAD index for candidate pages (never whole pages). */
  async search(repoId: string, input: SearchInput, signal?: AbortSignal): Promise<SearchResponse> {
    const query = typeof input.query === 'string' ? input.query.trim() : ''
    if (query === '') throw new WikiError('WIKI_INVALID_INPUT', 'query is required')
    if (query.length > 200) throw new WikiError('WIKI_INVALID_INPUT', 'query must be at most 200 characters')
    const limitInput = input.limit ?? 10
    if (!Number.isInteger(limitInput) || limitInput < 1 || limitInput > 50) throw new WikiError('WIKI_INVALID_INPUT', 'limit must be an integer from 1 to 50')
    const after = parseTime(input.after, 'after')
    const before = parseTime(input.before, 'before')
    const resolved = await resolveBranch(this.manager, repoId, input.branch, signal)
    const record = resolved.record
    const branch = resolved.branch
    const fresh = await this.ensureFreshAt(repoId, record, branch, resolved.head, signal)
    const dbPath = searchCachePath(record.localPath, branch, record.branch)
    const terms = query.toLowerCase().split(/\s+/).filter(term => term !== '').slice(0, 8)
    let rows: PageRow[]
    try {
      try {
        rows = await this.queryCandidates(dbPath, query, terms)
      } catch {
        rows = await this.queryLikeFallback(dbPath, query)
      }
    } catch (error: unknown) {
      throw new WikiError('WIKI_INDEX_DEGRADED', `index degraded: search query failed: ${errorMessage(error)}`)
    }
    const kindFilter = typeof input.kind === 'string' && input.kind.trim() !== '' ? input.kind.trim() : undefined
    const includeArchived = input.includeArchived === true
    const lowerQuery = query.toLowerCase()
    const scored: { row: PageRow; item: SearchItem; time?: number }[] = []
    for (const row of rows) {
      if (!includeArchived && row.status !== 'active') continue
      if (kindFilter !== undefined && row.kind !== kindFilter) continue
      let aliases: string[] = []
      try { const parsed = JSON.parse(row.aliases) as unknown; if (Array.isArray(parsed)) aliases = parsed.filter((item): item is string => typeof item === 'string') } catch { aliases = [] }
      const titleLower = row.title.toLowerCase()
      const aliasLower = aliases.join(' ').toLowerCase()
      const bodyLower = row.body.toLowerCase()
      const haystack = `${titleLower}\n${aliasLower}\n${bodyLower}`
      if (!terms.every(term => haystack.includes(term))) continue
      const matches: string[] = []
      let score = 0
      if (titleLower === lowerQuery) score += 24
      else if (titleLower.startsWith(lowerQuery)) score += 12
      if (titleLower.includes(lowerQuery)) { score += 8; matches.push('title') }
      else if (terms.some(term => titleLower.includes(term))) { score += 4; matches.push('title') }
      if (aliasLower.includes(lowerQuery)) { score += 5; matches.push('aliases') }
      else if (terms.some(term => aliasLower.includes(term))) { score += 2; matches.push('aliases') }
      let bodyHits = 0
      for (const term of terms) {
        let from = 0
        while (from < bodyLower.length) {
          const found = bodyLower.indexOf(term, from)
          if (found === -1) break
          bodyHits += 1
          from = found + Math.max(1, term.length)
          if (bodyHits > 50) break
        }
      }
      if (bodyHits > 0) { score += Math.min(10, bodyHits); matches.push('body') }
      if (matches.length === 0) matches.push('body')
      scored.push({
        row,
        item: {
          pageId: row.page_id, title: row.title, path: row.path, revision: row.blob,
          kind: row.kind, status: row.status, aliases,
          snippet: excerptBody(row.body, query, 180), matches, score,
        },
      })
    }
    scored.sort((left, right) => right.item.score - left.item.score || left.item.title.localeCompare(right.item.title))
    let filtered = scored
    if (after !== undefined || before !== undefined) {
      const kept: typeof scored = []
      for (const candidate of scored.slice(0, 120)) {
        const time = await this.lastModified(record.localPath, fresh.head, candidate.row.path, signal)
        if (time === undefined) continue
        if (after !== undefined && time < Math.floor(after / 1000)) continue
        if (before !== undefined && time > Math.ceil(before / 1000)) continue
        kept.push({ ...candidate, time })
        if (kept.length >= limitInput) break
      }
      filtered = kept
    }
    const items = filtered.slice(0, limitInput).map(entry => entry.item)
    return { repoId, branch, head: fresh.head, query, items, total: filtered.length, index: { status: fresh.status } }
  }
}
