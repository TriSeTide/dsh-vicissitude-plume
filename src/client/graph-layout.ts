/**
 * Pure client-side graph helpers: deterministic 2D force layout,
 * optional same-folder structural links, and local (neighborhood) subgraphs.
 * No external graph library and no DOM access; unit-testable.
 * @module @trisetide/vicissitude-plume/client/graph-layout
 */

import type { GraphLink, GraphNode } from './api.ts'

export interface ViewLink {
  readonly source: string
  readonly target: string
  readonly label: string
  readonly aux: boolean
}

export interface GraphPoint {
  readonly x: number
  readonly y: number
  readonly radius: number
}

export interface GraphLayout {
  readonly points: Record<string, GraphPoint>
  readonly width: number
  readonly height: number
}

export interface LocalSubgraph {
  readonly nodes: readonly GraphNode[]
  readonly links: readonly ViewLink[]
}

export const GRAPH_WIDTH = 960
export const GRAPH_HEIGHT = 640
const GRAPH_PADDING = 46
const GOLDEN_ANGLE = 2.399963229

/** Radius grows with sqrt(degree) like common LLM-wiki graph views. */
export function nodeRadius(degree: number): number {
  return Math.min(25, 4.4 + Math.sqrt(Math.max(0, degree)) * 1.3)
}

/** Folder part of a wiki path ("wiki/diaries/witness/.../2026-08-01/a.md" -> folder path). */
export function folderOfPath(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const slash = normalized.lastIndexOf('/')
  return slash <= 0 ? '' : normalized.slice(0, slash)
}

function unorderedPairKey(a: string, b: string): string {
  return a < b ? a + '\u0000' + b : b + '\u0000' + a
}

/** Real wiki links tagged as non-auxiliary view edges. */
export function realViewLinks(links: readonly GraphLink[]): ViewLink[] {
  return links.map(link => ({ source: link.source, target: link.target, label: link.label, aux: false }))
}

/**
 * Optional structural helper lines: within each folder, connect every member
 * to a deterministic folder anchor (highest degree in the real graph, then path).
 * These are NOT real references; they are rendered dashed and can be toggled off.
 */
export function folderViewLinks(nodes: readonly GraphNode[], real: readonly ViewLink[]): ViewLink[] {
  const realPairs = new Set<string>()
  for (const link of real) realPairs.add(unorderedPairKey(link.source, link.target))
  const groups = new Map<string, GraphNode[]>()
  for (const node of nodes) {
    const folder = folderOfPath(node.path)
    const group = groups.get(folder) ?? []
    group.push(node)
    groups.set(folder, group)
  }
  const result: ViewLink[] = []
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const sorted = [...group].sort((a, b) => b.degree - a.degree || a.path.localeCompare(b.path))
    const anchor = sorted[0]!
    for (const node of sorted.slice(1)) {
      if (realPairs.has(unorderedPairKey(anchor.pageId, node.pageId))) continue
      result.push({ source: anchor.pageId, target: node.pageId, label: '', aux: true })
    }
  }
  return result
}

/** Neighborhood subgraph around one focus node using the currently displayed edge kinds. */
export function localSubgraph(nodes: readonly GraphNode[], links: readonly ViewLink[], focusId: string | undefined, depth: number): LocalSubgraph {
  if (focusId === undefined || focusId === '') return { nodes: [], links: [] }
  const byId = new Map(nodes.map(node => [node.pageId, node] as const))
  if (!byId.has(focusId)) return { nodes: [], links: [] }
  const adjacency = new Map<string, Set<string>>()
  for (const link of links) {
    if (!byId.has(link.source) || !byId.has(link.target)) continue
    if (!adjacency.has(link.source)) adjacency.set(link.source, new Set())
    if (!adjacency.has(link.target)) adjacency.set(link.target, new Set())
    adjacency.get(link.source)!.add(link.target)
    adjacency.get(link.target)!.add(link.source)
  }
  const kept = new Set<string>([focusId])
  let frontier: string[] = [focusId]
  const maxDepth = Math.max(0, Math.min(6, Math.floor(depth)))
  for (let level = 0; level < maxDepth; level++) {
    const next: string[] = []
    for (const current of frontier) {
      for (const neighbor of adjacency.get(current)?.values() ?? []) {
        if (kept.has(neighbor)) continue
        kept.add(neighbor)
        next.push(neighbor)
      }
    }
    if (next.length === 0) break
    frontier = next
  }
  const localNodes = nodes.filter(node => kept.has(node.pageId))
  const localLinks = links.filter(link => kept.has(link.source) && kept.has(link.target))
  return { nodes: localNodes, links: localLinks }
}

/** Deterministic 2D force-directed layout (scaled to the view box). */
export function computeForceLayout(nodes: readonly GraphNode[], links: readonly ViewLink[], anchorId?: string | undefined): GraphLayout {
  const count = nodes.length
  if (count === 0) return { points: {}, width: GRAPH_WIDTH, height: GRAPH_HEIGHT }
  const indexOf = new Map<string, number>()
  for (let i = 0; i < count; i++) indexOf.set(nodes[i]!.pageId, i)
  // Anchor the largest degree node near the center; start others on a golden-angle disk.
  let anchor = anchorId === undefined ? -1 : nodes.findIndex(node => node.pageId === anchorId)
  const explicitAnchor = anchor >= 0
  if (anchor < 0) {
    anchor = 0
    for (let i = 1; i < count; i++) {
      const degree = nodes[i]?.degree ?? 0
      if (degree > (nodes[anchor]?.degree ?? 0)) anchor = i
    }
  }
  const initialRadial = Math.min(GRAPH_WIDTH, GRAPH_HEIGHT) * 0.38
  const posX: number[] = []
  const posY: number[] = []
  const restCount = Math.max(1, count - 1)
  for (let i = 0; i < count; i++) {
    if (i === anchor) { posX.push(0); posY.push(0); continue }
    const rank = i < anchor ? i : i - 1
    const angle = rank * GOLDEN_ANGLE
    const rad = Math.sqrt((rank + 0.65) / restCount) * initialRadial
    // A small deterministic jitter avoids exact overlaps for adjacent same-folder nodes.
    const jitter = ((rank * 37) % 19) / 19 - 0.5
    posX.push(Math.cos(angle) * rad + jitter * 3)
    posY.push(Math.sin(angle) * rad + jitter * 2)
  }
  // Dedupe undirected pairs for layout; real links dominate, structuraling links are weak.
  const pairWeights = new Map<string, number>()
  for (const link of links) {
    const a = indexOf.get(link.source)
    const b = indexOf.get(link.target)
    if (a === undefined || b === undefined || a === b) continue
    const key = unorderedPairKey(link.source, link.target)
    pairWeights.set(key, (pairWeights.get(key) ?? 0) + (link.aux ? 0.24 : 1))
  }
  const pairList: { a: number; b: number; weight: number }[] = []
  for (const [key, weight] of pairWeights) {
    const parts = key.split('\u0000')
    const a = indexOf.get(parts[0] ?? '')
    const b = indexOf.get(parts[1] ?? '')
    if (a === undefined || b === undefined) continue
    pairList.push({ a, b, weight })
  }
  const area = GRAPH_WIDTH * GRAPH_HEIGHT
  const ideal = Math.max(24, Math.min(72, Math.sqrt(area / count) * 1.2))
  const repulsion = ideal * ideal
  const iterations = count <= 120 ? 210 : count <= 360 ? 150 : count <= 800 ? 80 : 45
  const radii = nodes.map(node => nodeRadius(node.degree))
  let temperature = Math.min(GRAPH_WIDTH, GRAPH_HEIGHT) * 0.15
  for (let step = 0; step < iterations; step++) {
    const dxs: number[] = []
    const dys: number[] = []
    for (let i = 0; i < count; i++) { dxs.push(0); dys.push(0) }
    // Repulsion: every node pushes every other node away.
    for (let i = 0; i < count; i++) {
      const xi = posX[i]!
      const yi = posY[i]!
      for (let j = i + 1; j < count; j++) {
        let dx = xi - posX[j]!
        let dy = yi - posY[j]!
        let dist = Math.sqrt(dx * dx + dy * dy)
        if (dist < 0.01) { dx = ((i + j) % 7) - 3 + 0.2; dy = ((i * 3 + j) % 5) - 2 + 0.3; dist = Math.sqrt(dx * dx + dy * dy) }
        const force = repulsion / dist
        const fx = dx / dist * force
        const fy = dy / dist * force
        dxs[i] = dxs[i]! + fx
        dys[i] = dys[i]! + fy
        dxs[j] = dxs[j]! - fx
        dys[j] = dys[j]! - fy
      }
    }
    // Attraction along displayed links (real and optional structural).
    for (const link of pairList) {
      const dx = posX[link.b]! - posX[link.a]!
      const dy = posY[link.b]! - posY[link.a]!
      const dist = Math.sqrt(dx * dx + dy * dy) + 0.01
      const force = link.weight * dist * dist / ideal
      const fx = dx / dist * force
      const fy = dy / dist * force
      dxs[link.a] = dxs[link.a]! + fx
      dys[link.a] = dys[link.a]! + fy
      dxs[link.b] = dxs[link.b]! - fx
      dys[link.b] = dys[link.b]! - fy
    }
    // Weak central gravity and bounded update.
    for (let i = 0; i < count; i++) {
      if (explicitAnchor && i === anchor) continue
      const gx = posX[i]! * (explicitAnchor ? 0 : -0.02)
      const gy = posY[i]! * (explicitAnchor ? 0 : -0.02)
      const dx = dxs[i]! + gx
      const dy = dys[i]! + gy
      const length = Math.sqrt(dx * dx + dy * dy)
      if (length > 0.0001) {
        const move = Math.min(length, temperature)
        posX[i] = posX[i]! + dx / length * move
        posY[i] = posY[i]! + dy / length * move
      }
    }
    // Collision relaxation keeps node circles (and the pinned local focus) from overlapping.
    const marginBase = explicitAnchor ? 18 : 5
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const involvesAnchor = explicitAnchor && (i === anchor || j === anchor)
        const minDist = radii[i]! + radii[j]! + (involvesAnchor ? marginBase + 18 : marginBase)
        let dx = posX[j]! - posX[i]!
        let dy = posY[j]! - posY[i]!
        let dist = Math.sqrt(dx * dx + dy * dy)
        if (dist < 0.001) { dx = ((i + j) % 5) - 2 + 0.3; dy = 0.7; dist = Math.sqrt(dx * dx + dy * dy) }
        if (dist < minDist) {
          const push = (minDist - dist) / dist
          const iFixed = explicitAnchor && i === anchor
          const jFixed = explicitAnchor && j === anchor
          const wi = iFixed ? 0 : (jFixed ? 1 : 0.5)
          const wj = jFixed ? 0 : (iFixed ? 1 : 0.5)
          posX[i] = posX[i]! - dx * push * wi
          posY[i] = posY[i]! - dy * push * wi
          posX[j] = posX[j]! + dx * push * wj
          posY[j] = posY[j]! + dy * push * wj
        }
      }
    }
    temperature *= 0.983
  }
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, posX[i]!)
    maxX = Math.max(maxX, posX[i]!)
    minY = Math.min(minY, posY[i]!)
    maxY = Math.max(maxY, posY[i]!)
  }
  const centerX = explicitAnchor ? posX[anchor]! : (minX + maxX) / 2
  const centerY = explicitAnchor ? posY[anchor]! : (minY + maxY) / 2
  let extentX = 1
  let extentY = 1
  for (let i = 0; i < count; i++) {
    extentX = Math.max(extentX, Math.abs(posX[i]! - centerX))
    extentY = Math.max(extentY, Math.abs(posY[i]! - centerY))
  }
  const usableHalfW = GRAPH_WIDTH / 2 - GRAPH_PADDING
  const usableHalfH = GRAPH_HEIGHT / 2 - GRAPH_PADDING
  const scale = Math.min(usableHalfW / extentX, usableHalfH / extentY)
  const points: Record<string, GraphPoint> = {}
  for (let i = 0; i < count; i++) {
    const node = nodes[i]!
    points[node.pageId] = {
      x: GRAPH_WIDTH / 2 + (posX[i]! - centerX) * scale,
      y: GRAPH_HEIGHT / 2 + (posY[i]! - centerY) * scale,
      radius: nodeRadius(node.degree),
    }
  }
  return { points, width: GRAPH_WIDTH, height: GRAPH_HEIGHT }
}

export interface LabelCandidate {
  readonly id: string
  readonly text: string
  readonly x: number
  readonly y: number
  readonly priority: number
}

export interface PlacedLabel extends LabelCandidate {
  readonly fontSize: number
}

/**
 * Greedy non-overlapping label placement in graph coordinates. Candidates are
 * sorted by priority first; overlapping bounding boxes are dropped so labels
 * never collide with one another. Approximate width handles CJK vs ASCII.
 */
export function placeLabels(candidates: readonly LabelCandidate[], scaleFactor = 1): PlacedLabel[] {
  const sorted = [...candidates].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id))
  const boxes: { x0: number; x1: number; y0: number; y1: number }[] = []
  const placed: PlacedLabel[] = []
  for (const item of sorted) {
    const fontSize = 11 / Math.max(0.6, scaleFactor)
    let width = 0
    for (const ch of item.text) width += ch.charCodeAt(0) > 255 ? fontSize : fontSize * 0.6
    const height = fontSize * 1.25
    const y = item.y
    const box = { x0: item.x - width / 2 - 2, x1: item.x + width / 2 + 2, y0: y - height - 2, y1: y + 2 }
    let overlaps = false
    for (const other of boxes) {
      if (box.x0 < other.x1 && box.x1 > other.x0 && box.y0 < other.y1 && box.y1 > other.y0) { overlaps = true; break }
    }
    if (overlaps) continue
    boxes.push(box)
    placed.push({ ...item, fontSize })
  }
  return placed
}
