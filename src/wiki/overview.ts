/**
 * Read the optional Git-tracked short index overview from the selected
 * repository's default-branch HEAD. Nothing is cached or written to state.
 * @module @trisetide/vicissitude-plume/wiki/overview
 */

import type { RepositoryRecord } from '../types.ts'
import { branchCommit, readObject, statInTree } from '../repo/gitRepo.ts'
import { parsePage } from './pages.ts'

/** Repository-relative path of the optional overview page. */
export const WIKI_OVERVIEW_PATH = 'wiki/overview.md'

/**
 * Return the active overview page body at the repository default-branch HEAD.
 * Missing, archived, malformed, empty, or unreadable overviews contribute no
 * text; failures never break prompt assembly.
 * @param record - repository whose default branch supplies the overview.
 * @returns the untruncated Markdown body, or an empty string.
 */
export async function readWikiOverview(record: RepositoryRecord): Promise<string> {
  try {
    const head = await branchCommit(record.localPath, record.branch)
    if (head === undefined) return ''
    const entry = await statInTree(record.localPath, head, WIKI_OVERVIEW_PATH)
    if (entry === undefined || entry.type !== 'blob') return ''
    const bytes = await readObject(record.localPath, entry.oid)
    const parsed = parsePage(bytes.toString('utf8'), WIKI_OVERVIEW_PATH, entry.oid)
    if (!parsed.ok || parsed.page.meta.status !== 'active') return ''
    return parsed.page.body.trim() === '' ? '' : parsed.page.body
  } catch {
    return ''
  }
}
