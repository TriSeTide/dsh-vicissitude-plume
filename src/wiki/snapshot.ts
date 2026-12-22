/**
 * Read a coherent snapshot of one repository revision: every Markdown page
 * under wiki/ plus source metadata under sources/. Git is the sole authority.
 * @module @trisetide/vicissitude-plume/wiki/snapshot
 */

import { WikiError } from '../errors.ts'
import type { RepoManager } from '../repo/manager.ts'
import { headCommit, listTree, readBlobs } from '../repo/gitRepo.ts'
import { parsePage, type WikiPage } from './pages.ts'

export interface SourceRecord {
  readonly sourceId: string
  readonly data: Record<string, unknown>
  readonly rawPath: string | null
}

export interface RepoSnapshot {
  readonly head: string
  readonly pages: readonly WikiPage[]
  readonly byId: ReadonlyMap<string, WikiPage>
  readonly byPath: ReadonlyMap<string, WikiPage>
  readonly sources: ReadonlyMap<string, SourceRecord>
  readonly sourceErrors: ReadonlyMap<string, string>
  readonly treePaths: ReadonlySet<string>
}

/** Parse one source JSON file; returns undefined when malformed. */
export function parseSourceRecord(sourceId: string, text: string): { record?: SourceRecord; error?: string } {
  let value: unknown
  try { value = JSON.parse(text) as unknown } catch { return { error: 'source file is not valid JSON' } }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { error: 'source file must be a JSON object' }
  const data = value as Record<string, unknown>
  const rawValue = data['rawPath'] ?? data['raw']
  const rawPath = typeof rawValue === 'string' && rawValue.trim() !== '' ? rawValue.trim().replace(/\\/g, '/') : null
  return { record: { sourceId, data, rawPath } }
}

/** Load all pages and source metadata at a revision (default HEAD). */
export async function loadSnapshot(manager: RepoManager, repoId: string, ref?: string, signal?: AbortSignal): Promise<RepoSnapshot> {
  const record = await manager.requireRecord(repoId)
  let revision = ref
  if (revision === undefined) revision = await headCommit(record.localPath, signal === undefined ? {} : { signal })
  if (revision === undefined) throw new WikiError('WIKI_STORE_UNAVAILABLE', 'repository has no HEAD commit')
  const entries = await listTree(record.localPath, revision, ['wiki', 'sources', 'raw'], signal)
  const wikiEntries = entries.filter(entry => entry.type === 'blob' && entry.path.startsWith('wiki/') && entry.path.endsWith('.md'))
  const sourceEntries = entries.filter(entry => {
    if (entry.type !== 'blob') return false
    const match = /^sources\/([^/]+)\.json$/.exec(entry.path)
    return match !== null && (match[1] ?? '') !== ''
  })
  const blobs = await readBlobs(record.localPath, [...wikiEntries.map(entry => entry.oid), ...sourceEntries.map(entry => entry.oid)], signal)
  const pages: WikiPage[] = []
  const byId = new Map<string, WikiPage>()
  const byPath = new Map<string, WikiPage>()
  for (const entry of wikiEntries) {
    const bytes = blobs.get(entry.oid)
    if (bytes === undefined) throw new WikiError('WIKI_STORE_CORRUPT', `git blob is missing for ${entry.path}`)
    const parsed = parsePage(bytes.toString('utf8'), entry.path, entry.oid)
    if (!parsed.ok) throw new WikiError('WIKI_STORE_CORRUPT', parsed.error)
    if (byId.has(parsed.page.meta.pageId)) {
      throw new WikiError('WIKI_STORE_CORRUPT', `duplicate pageId ${parsed.page.meta.pageId} at ${entry.path}`)
    }
    if (byPath.has(entry.path)) throw new WikiError('WIKI_STORE_CORRUPT', `duplicate page path ${entry.path}`)
    pages.push(parsed.page)
    byId.set(parsed.page.meta.pageId, parsed.page)
    byPath.set(entry.path, parsed.page)
  }
  pages.sort((left, right) => left.path.localeCompare(right.path))
  const sources = new Map<string, SourceRecord>()
  const sourceErrors = new Map<string, string>()
  for (const entry of sourceEntries) {
    const match = /^sources\/([^/]+)\.json$/.exec(entry.path)
    const sourceId = match?.[1] ?? ''
    const bytes = blobs.get(entry.oid)
    if (bytes === undefined) {
      sourceErrors.set(sourceId, 'git blob is missing')
      continue
    }
    const parsed = parseSourceRecord(sourceId, bytes.toString('utf8'))
    if (parsed.record === undefined) sourceErrors.set(sourceId, parsed.error ?? 'invalid source record')
    else sources.set(sourceId, parsed.record)
  }
  return {
    head: revision,
    pages,
    byId,
    byPath,
    sources,
    sourceErrors,
    treePaths: new Set(entries.map(entry => entry.path)),
  }
}

/** Resolve a source's raw snapshot path and verify it stays inside the repository tree. */
export function resolveRawPath(record: SourceRecord, snapshot: RepoSnapshot): string | undefined {
  const raw = record.rawPath
  if (raw === null || raw === '') return undefined
  const normalized = raw.replace(/^(\.\/)+/, '').replace(/^\/+/, '')
  if (normalized.split('/').some(segment => segment === '..' || segment === '.' || segment === '')) return undefined
  return snapshot.treePaths.has(normalized) ? normalized : undefined
}