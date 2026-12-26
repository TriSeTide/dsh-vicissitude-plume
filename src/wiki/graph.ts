/**
 * Read-only knowledge-graph model for one Wiki branch HEAD.
 * Nodes are parsed pages (active plus optionally archived); edges come from
 * `[[pageId|label]]` wiki links plus page-to-source ownership. The graph is
 * derived from the same Git snapshot as browsing and never writes state.
 * @module @trisetide/vicissitude-plume/wiki/graph
 */

import type { RepoManager } from '../repo/manager.ts'
import { resolveBranch } from '../repo/branches.ts'
import { parseLinks } from './pages.ts'
import { loadSnapshot, type RepoSnapshot } from './snapshot.ts'

/** One page node in the graph. */
export interface GraphNode {
  readonly pageId: string
  readonly title: string
  readonly path: string
  readonly kind: string | null
  readonly status: string
  readonly aliases: readonly string[]
  /** Number of distinct linked neighbors (in + out). */
  readonly degree: number
  readonly inDegree: number
  readonly outDegree: number
  /** Number of distinct existing pages this page links to. */
  readonly linkCount: number
  /** Number of distinct existing pages that link here. */
  readonly backlinkCount: number
  readonly sourceCount: number
  /** True when this page has no wiki-link neighbor in the visible graph. */
  readonly orphan: boolean
}

/** One directed wiki-link edge between existing visible pages. */
export interface GraphLink {
  readonly source: string
  readonly target: string
  readonly label: string
}

/** One page-to-source ownership relation for the source overlay. */
export interface GraphSourceLink {
  readonly pageId: string
  readonly sourceId: string
  readonly available: boolean
}

/** Counts of nodes by kind (null folded to `unknown`). */
export interface GraphKindCount {
  readonly kind: string
  readonly count: number
}

/** Complete graph payload for a branch HEAD. */
export interface WikiGraph {
  readonly repoId: string
  readonly branch: string
  readonly head: string
  readonly availableBranches: readonly string[]
  readonly includeArchived: boolean
  readonly nodes: readonly GraphNode[]
  readonly links: readonly GraphLink[]
  readonly sourceLinks: readonly GraphSourceLink[]
  readonly kinds: readonly GraphKindCount[]
  readonly stats: {
    readonly pageCount: number
    readonly linkCount: number
    readonly orphanCount: number
    readonly sourceCount: number
  }
}

/** Optional graph request filters. */
export interface GraphInput {
  readonly branch?: unknown
  readonly includeArchived?: unknown
  readonly kind?: unknown
}

interface DraftNode {
  readonly pageId: string
  readonly title: string
  readonly path: string
  readonly kind: string | null
  readonly status: string
  readonly aliases: readonly string[]
  readonly sourceCount: number
}

/** Build graph nodes, directed links, and source relations from an already loaded snapshot. */
export function buildGraphFromSnapshot(snapshot: RepoSnapshot, includeArchived: boolean): {
  nodes: GraphNode[]
  links: GraphLink[]
  sourceLinks: GraphSourceLink[]
  kinds: GraphKindCount[]
  stats: { pageCount: number; linkCount: number; orphanCount: number; sourceCount: number }
} {
  const visible = snapshot.pages.filter(page => includeArchived || page.meta.status === 'active')
  const visibleIds = new Set(visible.map(page => page.meta.pageId))
  const drafts: DraftNode[] = visible.map(page => ({
    pageId: page.meta.pageId,
    title: page.meta.title,
    path: page.path,
    kind: page.meta.kind === undefined || page.meta.kind === '' ? null : page.meta.kind,
    status: page.meta.status,
    aliases: page.meta.aliases,
    sourceCount: page.meta.sources.length,
  }))
  drafts.sort((left, right) => left.path.localeCompare(right.path))

  // Collect directed links; de-duplicate identical source/target/label triples
  // but keep different labels on the same pair as distinct relation evidence.
  const seen = new Set<string>()
  const links: GraphLink[] = []
  const outCounts = new Map<string, number>()
  const inCounts = new Map<string, number>()
  const neighbors = new Map<string, Set<string>>()
  for (const page of visible) {
    const sourceId = page.meta.pageId
    for (const link of parseLinks(page.body).links) {
      if (!visibleIds.has(link.pageId)) continue
      const key = `${sourceId}\u0000${link.pageId}\u0000${link.label}`
      if (seen.has(key)) continue
      seen.add(key)
      links.push({ source: sourceId, target: link.pageId, label: link.label })
      outCounts.set(sourceId, (outCounts.get(sourceId) ?? 0) + 1)
      inCounts.set(link.pageId, (inCounts.get(link.pageId) ?? 0) + 1)
      if (sourceId !== link.pageId) {
        if (!neighbors.has(sourceId)) neighbors.set(sourceId, new Set())
        if (!neighbors.has(link.pageId)) neighbors.set(link.pageId, new Set())
        neighbors.get(sourceId)!.add(link.pageId)
        neighbors.get(link.pageId)!.add(sourceId)
      }
    }
  }
  links.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target) || a.label.localeCompare(b.label))

  // Source relations: only sources that exist in the snapshot are drawn as
  // source nodes; missing references still count toward node.sourceCount.
  const sourceLinks: GraphSourceLink[] = []
  for (const page of visible) {
    const seenSources = new Set<string>()
    for (const sourceId of page.meta.sources) {
      if (seenSources.has(sourceId)) continue
      seenSources.add(sourceId)
      sourceLinks.push({ pageId: page.meta.pageId, sourceId, available: snapshot.sources.has(sourceId) })
    }
  }
  sourceLinks.sort((a, b) => a.pageId.localeCompare(b.pageId) || a.sourceId.localeCompare(b.sourceId))

  const nodes: GraphNode[] = drafts.map(draft => {
    const outDegree = outCounts.get(draft.pageId) ?? 0
    const inDegree = inCounts.get(draft.pageId) ?? 0
    const degree = neighbors.get(draft.pageId)?.size ?? 0
    return { ...draft, degree, inDegree, outDegree, linkCount: outDegree, backlinkCount: inDegree, orphan: degree === 0 }
  })

  const kindMap = new Map<string, number>()
  for (const node of nodes) {
    const key = node.kind ?? 'unknown'
    kindMap.set(key, (kindMap.get(key) ?? 0) + 1)
  }
  const kinds = [...kindMap.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind))
  const usedSourceIds = new Set(sourceLinks.map(link => link.sourceId))
  return {
    nodes, links, sourceLinks, kinds,
    stats: {
      pageCount: nodes.length,
      linkCount: links.length,
      orphanCount: nodes.filter(node => node.orphan).length,
      sourceCount: usedSourceIds.size,
    },
  }
}

/** Read-only graph service facade over the Git snapshot. */
export class GraphService {
  constructor(private readonly manager: RepoManager) {}

  /** Build the graph for one repository branch (default branch when omitted). */
  async graph(repoId: string, input: GraphInput = {}, signal?: AbortSignal): Promise<WikiGraph> {
    const includeArchived = input.includeArchived === true
    const resolved = await resolveBranch(this.manager, repoId, input.branch, signal)
    const snapshot = await loadSnapshot(this.manager, repoId, resolved.head, signal)
    const built = buildGraphFromSnapshot(snapshot, includeArchived)
    return {
      repoId, branch: resolved.branch, head: snapshot.head,
      availableBranches: [...resolved.availableBranches], includeArchived,
      nodes: built.nodes, links: built.links, sourceLinks: built.sourceLinks, kinds: built.kinds, stats: built.stats,
    }
  }
}
