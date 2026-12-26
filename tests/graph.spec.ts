import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createHarness } from './helpers.ts'
import { executeWikiCommit } from '../src/wiki/commit.ts'
import { GraphService } from '../src/wiki/graph.ts'
import { folderOfPath, folderViewLinks, localSubgraph, computeForceLayout, nodeRadius, placeLabels, realViewLinks } from '../src/client/graph-layout.ts'

async function graphHarness() {
  const h = await createHarness()
  onTestFinished(h.cleanup)
  const view = await h.manager.addRepository({ name: 'Graph Wiki', location: join(h.root, 'graph-wiki') })
  const repoId = view.repoId
  const ctx = { manager: h.manager, search: h.search, repoId, sessionId: 'session-graph' }
  const created = await executeWikiCommit(ctx, {
    idempotencyKey: 'graph-fixture-1',
    operations: [
      { op: 'create', tempKey: 'a', title: 'Alpha', kind: 'topic', path: 'wiki/topics/alpha.md', aliases: ['A-one'], body: 'Alpha links [[~b|Beta]] twice [[~b|Beta]] and [[~c|Gamma]].\n' },
      { op: 'create', tempKey: 'b', title: 'Beta', kind: 'topic', path: 'wiki/topics/beta.md', body: 'Beta links back to [[~a|Alpha]].\n' },
      { op: 'create', tempKey: 'c', title: 'Gamma', kind: 'note', path: 'wiki/notes/gamma.md', body: 'Gamma has no links.\n' },
      { op: 'create', title: 'Note', kind: 'note', path: 'wiki/topics/note.md', body: 'Same folder as alpha but no real link.\n' },
    ],
  })
  const get = (title: string) => created.pages.find(page => page.title === title)!
  return { h, view, repoId, ctx, created, alpha: get('Alpha'), beta: get('Beta'), gamma: get('Gamma'), note: get('Note') }
}

describe('read-only Wiki knowledge graph data', () => {
  it('builds directed wikilink edges, de-duplicates identical links, ignores dangling targets, and reports degrees/orphans/kinds', async () => {
    const f = await graphHarness()
    const service = new GraphService(f.h.manager)
    const graph = await service.graph(f.repoId)
    expect(graph.repoId).toBe(f.repoId)
    expect(graph.branch).toBe('main')
    expect(graph.head).toBe(f.created.changeSetId)
    const node = (id: string) => graph.nodes.find(item => item.pageId === id)!
    const alpha = node(f.alpha.pageId), beta = node(f.beta.pageId), gamma = node(f.gamma.pageId), note = node(f.note.pageId)
    expect(alpha).toMatchObject({ title: 'Alpha', kind: 'topic', status: 'active', outDegree: 2, inDegree: 1, degree: 2, orphan: false, sourceCount: 0 })
    expect(alpha.aliases).toEqual(['A-one'])
    expect(beta).toMatchObject({ outDegree: 1, inDegree: 1, degree: 1, orphan: false })
    expect(gamma).toMatchObject({ outDegree: 0, inDegree: 1, degree: 1, orphan: false })
    expect(note).toMatchObject({ outDegree: 0, inDegree: 0, degree: 0, orphan: true })
    const ours = graph.links.filter(link => [f.alpha.pageId, f.beta.pageId, f.gamma.pageId, f.note.pageId].includes(link.source))
    expect(ours).toEqual(expect.arrayContaining([
      { source: f.alpha.pageId, target: f.beta.pageId, label: 'Beta' },
      { source: f.alpha.pageId, target: f.gamma.pageId, label: 'Gamma' },
      { source: f.beta.pageId, target: f.alpha.pageId, label: 'Alpha' },
    ]))
    expect(graph.kinds).toEqual(expect.arrayContaining([{ kind: 'topic', count: 2 }, { kind: 'note', count: 2 }]))
    expect(graph.stats.pageCount).toBe(graph.nodes.length)
    expect(graph.stats.linkCount).toBe(graph.links.length)
    expect(graph.stats.orphanCount).toBe(graph.nodes.filter(item => item.orphan).length)
    expect(graph.sourceLinks).toEqual([])
  })

  it('excludes archived nodes and their links by default and includes them when requested', async () => {
    const f = await graphHarness()
    await executeWikiCommit(f.ctx, {
      idempotencyKey: 'archive-gamma',
      operations: [{ op: 'archive', pageId: f.gamma.pageId, baseRevision: f.gamma.revision }],
    })
    const service = new GraphService(f.h.manager)
    const active = await service.graph(f.repoId)
    expect(active.nodes.some(item => item.pageId === f.gamma.pageId)).toBe(false)
    expect(active.links.some(link => link.target === f.gamma.pageId)).toBe(false)
    expect(active.nodes.find(item => item.pageId === f.alpha.pageId)!.outDegree).toBe(1)
    const withArchived = await service.graph(f.repoId, { includeArchived: true })
    expect(withArchived.nodes.find(item => item.pageId === f.gamma.pageId)).toMatchObject({ status: 'archived', orphan: false })
    expect(withArchived.links.some(link => link.target === f.gamma.pageId)).toBe(true)
  })

  it('reads a requested branch HEAD without switching the working tree', async () => {
    const f = await graphHarness()
    const feature = await executeWikiCommit(f.ctx, {
      idempotencyKey: 'feature-graph',
      branch: 'feature', createBranch: true,
      operations: [{ op: 'create', title: 'Feature only', kind: 'topic', path: 'wiki/topics/feature.md', body: 'Only on feature.\n' }],
    })
    const service = new GraphService(f.h.manager)
    const mainGraph = await service.graph(f.repoId)
    const featureGraph = await service.graph(f.repoId, { branch: 'feature' })
    expect(mainGraph.head).toBe(f.created.changeSetId)
    expect(mainGraph.nodes.some(item => item.title === 'Feature only')).toBe(false)
    expect(featureGraph.branch).toBe('feature')
    expect(featureGraph.head).toBe(feature.changeSetId)
    expect(featureGraph.nodes.some(item => item.title === 'Feature only')).toBe(true)
    expect(featureGraph.availableBranches).toEqual(expect.arrayContaining(['main', 'feature']))
  })
})

describe('client graph layout helpers', () => {
  it('derives deterministic same-folder helper links and local subgraphs from view links', async () => {
    const f = await graphHarness()
    const graph = await new GraphService(f.h.manager).graph(f.repoId)
    const real = realViewLinks(graph.links)
    const folders = folderViewLinks(graph.nodes, real)
    expect(folderOfPath('wiki/topics/alpha.md')).toBe('wiki/topics')
    expect(folders.some(link => link.source === f.alpha.pageId && link.target === f.note.pageId && link.aux)).toBe(true)
    expect(folders.some(link => [link.source, link.target].includes(f.alpha.pageId) && [link.source, link.target].includes(f.beta.pageId))).toBe(false)
    const scope = localSubgraph(graph.nodes, [...real, ...folders], f.alpha.pageId, 1)
    expect(scope.nodes.map(node => node.pageId).sort()).toEqual([f.alpha.pageId, f.beta.pageId, f.note.pageId, f.gamma.pageId].sort())
    const onlyReal = localSubgraph(graph.nodes, real, f.alpha.pageId, 1)
    expect(onlyReal.nodes.map(node => node.pageId).sort()).toEqual([f.alpha.pageId, f.beta.pageId, f.gamma.pageId].sort())
    expect(localSubgraph(graph.nodes, real, 'pg_missing', 1)).toEqual({ nodes: [], links: [] })
  })

  it('computes a deterministic bounded force layout with degree-scaled radii', async () => {
    const f = await graphHarness()
    const graph = await new GraphService(f.h.manager).graph(f.repoId)
    const links = [...realViewLinks(graph.links), ...folderViewLinks(graph.nodes, realViewLinks(graph.links))]
    const first = computeForceLayout(graph.nodes, links)
    const second = computeForceLayout(graph.nodes, links)
    expect(first.points).toEqual(second.points)
    expect(Object.keys(first.points)).toHaveLength(graph.nodes.length)
    for (const point of Object.values(first.points)) {
      expect(Number.isFinite(point.x)).toBe(true)
      expect(Number.isFinite(point.y)).toBe(true)
      expect(point.x).toBeGreaterThanOrEqual(0)
      expect(point.x).toBeLessThanOrEqual(first.width)
      expect(point.y).toBeGreaterThanOrEqual(0)
      expect(point.y).toBeLessThanOrEqual(first.height)
    }
    const anchored = computeForceLayout(graph.nodes, links, f.note.pageId)
    const anchorPoint = anchored.points[f.note.pageId]!
    expect(anchorPoint.x).toBeCloseTo(anchored.width / 2, 6)
    expect(anchorPoint.y).toBeCloseTo(anchored.height / 2, 6)
    expect(anchored.points[f.note.pageId]).not.toEqual(first.points[f.note.pageId])
    expect(nodeRadius(10)).toBeGreaterThan(nodeRadius(1))
    expect(nodeRadius(100000)).toBeLessThanOrEqual(25)
    expect(computeForceLayout([], [])).toEqual({ points: {}, width: first.width, height: first.height })
  })

  it('places non-overlapping labels with selected/search labels taking priority over hubs', () => {
    const candidates = [
      { id: 'low', text: '低优先级节点标签很长很长', x: 100, y: 100, priority: 10 },
      { id: 'focus', text: '焦点节点', x: 102, y: 102, priority: 1000 },
      { id: 'search', text: '搜索命中', x: 300, y: 300, priority: 900 },
      { id: 'another', text: '另一标签', x: 101, y: 101, priority: 5 },
    ]
    const placed = placeLabels(candidates, 1)
    const ids = placed.map(p => p.id)
    expect(ids).toContain('focus')
    expect(ids).toContain('search')
    expect(ids).not.toContain('low')
    expect(ids).not.toContain('another')
  })
})
