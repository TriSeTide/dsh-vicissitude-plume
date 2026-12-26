/**
 * Read-only knowledge-graph view for the Wiki browser. Renders pages as
 * kind-colored SVG nodes with real wikilink edges; hover highlights neighbors,
 * click opens the page. Optional same-folder helper lines are dashed and
 * clearly non-referential. No external graph library and no writes.
 * @module @trisetide/vicissitude-plume/client/WikiGraph
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GraphKindCount, GraphNode, VicissitudePlumeApi, WikiGraph } from './api.ts'
import { messageOf } from './api.ts'
import { subscribeChanged } from './events.ts'
import {
  GRAPH_HEIGHT, GRAPH_WIDTH, computeForceLayout, folderViewLinks, localSubgraph, realViewLinks,
  placeLabels, type GraphLayout, type ViewLink,
} from './graph-layout.ts'

export interface WikiGraphProps {
  readonly api: VicissitudePlumeApi
  readonly t: PropsLocale<'vicissitudePlume'>['t']
  readonly repoId: string
  readonly branch: string
  readonly includeArchived: boolean
  readonly selectedPageId?: string | undefined
  readonly onOpenPage: (pageId: string) => void
  readonly onChangeArchived: (next: boolean) => void
}

const KIND_COLORS: Record<string, string> = {
  index: '#7b8ba6',
  memory: '#e1a43a',
  soul: '#a878e0',
  user: '#43a0d8',
  relationship: '#e5628b',
  autobiography: '#43ad8e',
  diary: '#d8b33b',
  witness: '#6684e8',
  overview: '#76a073',
  unknown: '#98a2b3',
}
const FALLBACK_COLORS = ['#5f8fe0', '#3fae8f', '#dd708c', '#dba24a', '#b085de', '#4ca5c9', '#c99a55', '#6aa89a']
const GRAPH_CSS = [
  '.vicissitude-plume-graph-layout { display: grid; grid-template-columns: minmax(220px, 264px) minmax(0, 1fr); gap: 16px; align-items: stretch; min-width: 0; }',
  '.vicissitude-plume-graph-stage { position: relative; min-width: 0; height: calc(100vh - 300px); min-height: 520px; max-height: 840px; }',
  '.vicissitude-plume-graph-svg { display: block; width: 100%; height: 100%; touch-action: none; user-select: none; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); }',
  '.vicissitude-plume-graph-node { cursor: pointer; }',
  '.vicissitude-plume-graph-node:focus-visible { outline: none; }',
  '.vicissitude-plume-graph-node:focus-visible circle { stroke: var(--dsw-alias-state-business-primary); stroke-width: 2.5; }',
  '.vicissitude-plume-graph-zoom { position: absolute; top: 10px; right: 10px; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; max-width: calc(100% - 20px); }',
  '.vicissitude-plume-graph-legend { display: flex; flex-wrap: wrap; gap: 4px 8px; }',
  '@media (max-width: 900px) { .vicissitude-plume-graph-layout { grid-template-columns: minmax(0, 1fr); } .vicissitude-plume-graph-stage { height: 68vh; min-height: 420px; } }',
].join('\n')

const styles: Record<string, CSSProperties> = {
  shell: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 },
  toolbar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', padding: '10px 12px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)' },
  group: { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' },
  button: { flex: 'none', padding: '5px 10px', fontSize: '12px', lineHeight: '18px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  buttonSmall: { flex: 'none', padding: '3px 8px', fontSize: '11px', lineHeight: '17px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  activeButton: { background: 'var(--dsw-alias-bg-layer-3)' },
  input: { boxSizing: 'border-box', flex: '1 1 220px', minWidth: '160px', maxWidth: '420px', height: '32px', padding: '0 8px', fontSize: '13px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  select: { boxSizing: 'border-box', height: '30px', padding: '0 6px', fontSize: '12px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  caption: { fontSize: '11px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
  sidebar: { display: 'flex', flexDirection: 'column', gap: '10px', minWidth: 0, padding: '14px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)', alignSelf: 'start' },
  sideTitle: { margin: 0, fontSize: '13px', lineHeight: '20px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
  stats: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '6px' },
  stat: { display: 'flex', flexDirection: 'column', gap: '1px', padding: '6px 8px', background: 'var(--dsw-alias-bg-base)', borderRadius: 'var(--dsw-radius-sm)', border: '0.5px solid var(--dsw-alias-border-l3)' },
  statValue: { fontSize: '16px', lineHeight: '22px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
  statLabel: { fontSize: '10px', lineHeight: '15px', color: 'var(--dsw-alias-label-tertiary)' },
  check: { display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' },
  muted: { margin: 0, fontSize: '11px', lineHeight: '17px', color: 'var(--dsw-alias-label-tertiary)' },
  legendItem: { display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' },
  dot: { display: 'inline-block', width: '8px', height: '8px', borderRadius: '999px', flex: 'none' },
  divider: { height: '0.5px', background: 'var(--dsw-alias-border-l3)', margin: '2px 0' },
  stageCard: { position: 'relative', minWidth: 0 },
  zoom: { display: 'flex', alignItems: 'center', gap: '4px', padding: '3px', borderRadius: 'var(--dsw-radius-sm)', background: 'var(--dsw-alias-bg-module-platform)', border: '0.5px solid var(--dsw-alias-border-l3)' },
  zoomValue: { minWidth: '40px', textAlign: 'center', fontSize: '11px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
  footer: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px', minHeight: '24px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
  footerTitle: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
  error: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '8px 12px', border: '0.5px solid var(--dsw-alias-state-error-primary)', borderRadius: 'var(--dsw-radius-sm)', color: 'var(--dsw-alias-state-error-primary)', fontSize: '12px', lineHeight: '18px' },
  centered: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px', minHeight: '260px', padding: '24px', textAlign: 'center', border: '0.5px dashed var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' },
}

interface Viewport { readonly zoom: number; readonly x: number; readonly y: number }
interface DragState { readonly pointerId: number; readonly startX: number; readonly startY: number; readonly originX: number; readonly originY: number }
const INITIAL_VIEWPORT: Viewport = { zoom: 1, x: 0, y: 0 }

const scheduleFrame: (cb: () => void) => number = typeof requestAnimationFrame === 'function'
  ? cb => requestAnimationFrame(() => cb())
  : cb => setTimeout(cb, 16) as unknown as number
const cancelFrame: (id: number) => void = typeof cancelAnimationFrame === 'function'
  ? id => cancelAnimationFrame(id)
  : id => clearTimeout(id)

function viewBoxString(vp: Viewport): string {
  const viewWidth = GRAPH_WIDTH / vp.zoom
  const viewHeight = GRAPH_HEIGHT / vp.zoom
  return `${String((GRAPH_WIDTH - viewWidth) / 2 + vp.x)} ${String((GRAPH_HEIGHT - viewHeight) / 2 + vp.y)} ${String(viewWidth)} ${String(viewHeight)}`
}

function findGraphNodeId(target: EventTarget | null): string | undefined {
  if (target === null || typeof (target as Element).closest !== 'function') return undefined
  const node = (target as Element).closest('[data-graph-node]')
  return node === null ? undefined : node.getAttribute('data-graph-node') ?? undefined
}

interface EdgePathSpec {
  readonly key: string
  readonly d: string
  readonly aux: boolean
  readonly strokeWidth: number
  readonly strokeOpacity: number
  readonly count: number
}

/**
 * Group edges into a handful of batched <path> elements keyed by style bucket
 * (at most ~3 paths even for thousands of links). Skia strokes a single batched
 * path orders of magnitude faster than thousands of individual <line> elements
 * each carrying its own opacity layer, cutting edge pan/hover raster from ~80ms
 * to <10ms with identical geometry, color and alpha.
 */
function buildEdgePaths(
  aux: readonly ViewLink[],
  real: readonly ViewLink[],
  points: GraphLayout['points'],
  activeId: string | undefined,
): EdgePathSpec[] {
  const buckets = new Map<string, { parts: string[]; count: number; aux: boolean; strokeWidth: number; strokeOpacity: number }>()
  const push = (link: ViewLink, isAux: boolean): void => {
    const from = points[link.source]; const to = points[link.target]
    if (from === undefined || to === undefined) return
    const strokeWidth = !isAux && activeId !== undefined && (link.source === activeId || link.target === activeId) ? 1.8 : (isAux ? 1 : 1.1)
    const strokeOpacity = activeId !== undefined
      ? (link.source === activeId || link.target === activeId ? (isAux ? 0.7 : 0.95) : (isAux ? 0.04 : 0.1))
      : (isAux ? 0.28 : 0.42)
    const key = `${isAux ? 'aux' : 'real'}-${strokeOpacity}-${strokeWidth}`
    let b = buckets.get(key)
    if (b === undefined) {
      b = { parts: [], count: 0, aux: isAux, strokeWidth, strokeOpacity }
      buckets.set(key, b)
    }
    b.parts.push(`M${String(from.x)} ${String(from.y)}L${String(to.x)} ${String(to.y)}`)
    b.count += 1
  }
  for (const link of aux) push(link, true)
  for (const link of real) push(link, false)
  const out: EdgePathSpec[] = []
  for (const [key, b] of buckets) {
    out.push({ key, d: b.parts.join(''), aux: b.aux, strokeWidth: b.strokeWidth, strokeOpacity: b.strokeOpacity, count: b.count })
  }
  return out
}

const GraphNodeMark = memo(function GraphNodeMark(props: {
  readonly pageId: string
  readonly x: number
  readonly y: number
  readonly radius: number
  readonly color: string
  readonly selected: boolean
  readonly alpha: number
  readonly title: string
  readonly ariaLabel: string
}): ReactNode {
  return (
    <g
      className="vicissitude-plume-graph-node" data-graph-node={props.pageId} role="button" tabIndex={0}
      aria-label={props.ariaLabel} transform={`translate(${String(props.x)} ${String(props.y)})`}
    >
      <title>{props.title}</title>
      <circle r={props.radius} fill={props.color} fillOpacity={props.alpha} stroke={props.selected ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-bg-module-platform)'} strokeOpacity={props.alpha} strokeWidth={props.selected ? 2.5 : 1.2} />
    </g>
  )
})

type GraphT = WikiGraphProps['t']

const GraphToolbar = memo(function GraphToolbar(props: {
  readonly localMode: boolean
  readonly focusAvailable: boolean
  readonly depth: number
  readonly search: string
  readonly visibleNodes: readonly GraphNode[]
  readonly matchCount: number
  readonly t: GraphT
  readonly onGlobal: () => void
  readonly onLocal: () => void
  readonly onDepth: (depth: number) => void
  readonly onSearch: (value: string) => void
  readonly onOpenPage: (pageId: string) => void
}): ReactNode {
  const { t } = props
  return (
    <div style={styles.toolbar}>
      <div style={styles.group} role="group" aria-label={t('graphFilters')}>
        <button type="button" style={{ ...styles.button, ...(props.localMode ? {} : styles.activeButton) }} aria-pressed={!props.localMode} onClick={props.onGlobal}>{t('graphGlobal')}</button>
        <button type="button" style={{ ...styles.button, ...(props.localMode ? styles.activeButton : {}) }} aria-pressed={props.localMode} disabled={!props.focusAvailable} onClick={props.onLocal}>{t('graphLocal')}</button>
        <label style={styles.caption}>{t('graphDepth')} <select aria-label={t('graphDepth')} style={styles.select} value={String(props.depth)} disabled={!props.focusAvailable} onChange={event => props.onDepth(Number(event.target.value) || 1)}>
          <option value="1">1</option><option value="2">2</option><option value="3">3</option>
        </select></label>
      </div>
      <input type="search" aria-label={t('graphSearchPlaceholder')} placeholder={t('graphSearchPlaceholder')} style={styles.input} value={props.search} onChange={event => props.onSearch(event.target.value)} />
      <label style={styles.caption}>{t('graphJump')} <select aria-label={t('graphJump')} style={styles.select} value="" disabled={props.visibleNodes.length === 0} onChange={event => { if (event.target.value !== '') props.onOpenPage(event.target.value) }}>
        <option value="">—</option>
        {props.visibleNodes.map(node => <option key={node.pageId} value={node.pageId}>{node.title}</option>)}
      </select></label>
      {props.matchCount > 0 || props.search.trim() !== '' ? (props.search.trim() !== '' ? <span style={styles.caption}>{filled(t('graphSearchMatches'), { count: props.matchCount })}</span> : null) : null}
    </div>
  )
})

const GraphSidebar = memo(function GraphSidebar(props: {
  readonly graph: WikiGraph
  readonly hiddenSet: ReadonlySet<string>
  readonly showOrphans: boolean
  readonly showFolderLinks: boolean
  readonly includeArchived: boolean
  readonly colorByKind: Record<string, string>
  readonly localMode: boolean
  readonly focusTitle: string
  readonly t: GraphT
  readonly onToggleKind: (kind: string) => void
  readonly onShowOrphans: (next: boolean) => void
  readonly onShowFolderLinks: (next: boolean) => void
  readonly onChangeArchived: (next: boolean) => void
}): ReactNode {
  const { t, graph } = props
  return (
    <aside style={styles.sidebar} aria-label={t('graphSidebarAria')}>
      <h2 style={styles.sideTitle}>{t('graphFilters')}</h2>
      <div style={styles.stats}>
        <div style={styles.stat}><span style={styles.statValue}>{graph.stats.pageCount}</span><span style={styles.statLabel}>{t('graphPagesStat')}</span></div>
        <div style={styles.stat}><span style={styles.statValue}>{graph.stats.linkCount}</span><span style={styles.statLabel}>{t('graphLinksStat')}</span></div>
        <div style={styles.stat}><span style={styles.statValue}>{graph.stats.orphanCount}</span><span style={styles.statLabel}>{t('graphOrphansStat')}</span></div>
      </div>
      <div style={styles.divider} />
      <h3 style={styles.sideTitle}>{t('graphKinds')}</h3>
      <div style={styles.legend}>
        {graph.kinds.map(item => (
          <label key={item.kind} style={styles.legendItem}>
            <input type="checkbox" checked={!props.hiddenSet.has(item.kind)} onChange={() => props.onToggleKind(item.kind)} aria-label={filled(t('graphKindToggle'), { kind: kindLabel(item.kind, t) })} />
            <span style={{ ...styles.dot, background: props.colorByKind[item.kind] ?? '#98a2b3' }} />
            <span>{kindLabel(item.kind, t)} ({item.count})</span>
          </label>
        ))}
      </div>
      <div style={styles.divider} />
      <label style={styles.check}><input type="checkbox" checked={props.showOrphans} onChange={event => props.onShowOrphans(event.target.checked)} /><span>{t('graphShowOrphans')}</span></label>
      <label style={styles.check}><input type="checkbox" checked={props.showFolderLinks} onChange={event => props.onShowFolderLinks(event.target.checked)} /><span>{t('graphShowFolderLinks')}</span></label>
      <label style={styles.check}><input type="checkbox" checked={props.includeArchived} onChange={event => props.onChangeArchived(event.target.checked)} /><span>{t('includeArchived')}</span></label>
      {props.showFolderLinks ? <p style={styles.muted}>{t('graphFolderLegend')}</p> : null}
      <div style={styles.divider} />
      <p style={styles.muted}>{t('graphHoverHint')}</p>
      {props.localMode ? <p style={styles.muted}>{filled(t('graphFocus'), { title: props.focusTitle })}</p> : null}
    </aside>
  )
})
function clampZoom(value: number): number {
  return Math.max(0.5, Math.min(5, value))
}

function kindKeyOf(node: Pick<GraphNode, 'kind'>): string {
  return node.kind === null || node.kind === '' ? 'unknown' : node.kind
}

function kindLabel(kind: string, t: WikiGraphProps['t']): string {
  return kind === 'unknown' ? t('graphKindUnavailable') : kind
}

function colorForKind(kind: string, kinds: readonly GraphKindCount[]): string {
  const direct = KIND_COLORS[kind]
  if (direct !== undefined) return direct
  const index = kinds.findIndex(item => item.kind === kind)
  return FALLBACK_COLORS[(index < 0 ? 0 : index) % FALLBACK_COLORS.length] ?? '#98a2b3'
}

function filled(template: string, values: Record<string, string | number>): string {
  let result = template
  for (const [key, value] of Object.entries(values)) result = result.replaceAll(`{${key}}`, String(value))
  return result
}

/** Interactive read-only SVG knowledge graph for one repository branch. */
export function WikiGraphView(props: WikiGraphProps): ReactNode {
  const { api, t, repoId, branch, includeArchived, selectedPageId, onOpenPage, onChangeArchived } = props
  const [graph, setGraph] = useState<WikiGraph>()
  const [busy, setBusy] = useState(true)
  const [loadError, setLoadError] = useState<string>()
  const [search, setSearch] = useState('')
  const [hiddenKinds, setHiddenKinds] = useState<readonly string[]>([])
  const [showOrphans, setShowOrphans] = useState(true)
  const [showFolderLinks, setShowFolderLinks] = useState(true)
  const [localMode, setLocalMode] = useState(false)
  const [depth, setDepth] = useState(1)
  const [viewport, setViewport] = useState<Viewport>(INITIAL_VIEWPORT)
  const [hoveredId, setHoveredId] = useState<string>()
  const mounted = useRef(true)
  const loadSeq = useRef(0)
  const loadAbort = useRef<AbortController | null>(null)
  const drag = useRef<DragState | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const viewportRef = useRef<Viewport>(INITIAL_VIEWPORT)
  const hoveredRef = useRef<string | undefined>(undefined)
  const rafRef = useRef<number | null>(null)
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      loadSeq.current += 1
      loadAbort.current?.abort()
    }
  }, [])

  useEffect(() => {
    setSearch(''); setHiddenKinds([]); setShowOrphans(true); setShowFolderLinks(true)
    setLocalMode(false); setDepth(1); viewportRef.current = INITIAL_VIEWPORT; setViewport(INITIAL_VIEWPORT)
    hoveredRef.current = undefined; setHoveredId(undefined)
  }, [repoId, branch])

  const loadGraph = useCallback(async (): Promise<void> => {
    if (repoId === '' || branch === '') return
    loadAbort.current?.abort()
    const controller = new AbortController()
    loadAbort.current = controller
    const seq = ++loadSeq.current
    setBusy(true)
    setLoadError(undefined)
    try {
      const result = await api.graph({ repoId, branch, includeArchived }, controller.signal)
      if (!mounted.current || seq !== loadSeq.current) return
      setGraph(result)
      setLoadError(undefined)
    } catch (cause: unknown) {
      if (!mounted.current || seq !== loadSeq.current) return
      setGraph(undefined)
      setLoadError(messageOf(cause))
    } finally {
      if (seq === loadSeq.current) setBusy(false)
    }
  }, [api, repoId, branch, includeArchived])

  useEffect(() => {
    void loadGraph()
    return () => {
      loadSeq.current += 1
      loadAbort.current?.abort()
    }
  }, [loadGraph])

  useEffect(() => subscribeChanged(() => { void loadGraph() }), [loadGraph])

  const realLinks = useMemo(() => (graph === undefined ? [] : realViewLinks(graph.links)), [graph])
  const folderLinks = useMemo(() => (graph === undefined ? [] : folderViewLinks(graph.nodes, realLinks)), [graph, realLinks])
  const allLinks = useMemo<ViewLink[]>(() => (showFolderLinks ? [...realLinks, ...folderLinks] : [...realLinks]), [realLinks, folderLinks, showFolderLinks])
  const hiddenSet = useMemo(() => new Set(hiddenKinds), [hiddenKinds])
  const filteredNodes = useMemo(() => (graph === undefined ? [] : graph.nodes.filter(node => !hiddenSet.has(kindKeyOf(node)) && (showOrphans || !node.orphan))), [graph, hiddenSet, showOrphans])
  const filteredIdSet = useMemo(() => new Set(filteredNodes.map(node => node.pageId)), [filteredNodes])
  const filteredLinks = useMemo(() => allLinks.filter(link => filteredIdSet.has(link.source) && filteredIdSet.has(link.target)), [allLinks, filteredIdSet])
  const focusAvailable = graph !== undefined && selectedPageId !== undefined && graph.nodes.some(node => node.pageId === selectedPageId)
  useEffect(() => { if (localMode && !focusAvailable) setLocalMode(false) }, [localMode, focusAvailable])
  const scoped = useMemo(() => (localMode && focusAvailable ? localSubgraph(filteredNodes, filteredLinks, selectedPageId, depth) : { nodes: filteredNodes, links: filteredLinks }), [localMode, focusAvailable, filteredNodes, filteredLinks, selectedPageId, depth])
  const layout = useMemo<GraphLayout>(() => computeForceLayout(scoped.nodes, scoped.links, localMode && focusAvailable ? selectedPageId : undefined), [scoped, localMode, focusAvailable, selectedPageId])
  const normalizedSearch = search.trim().toLowerCase()
  const visibleNodes = useMemo(() => {
    if (normalizedSearch === '') return scoped.nodes
    return scoped.nodes.filter(node => [node.title, node.path, node.pageId, node.kind ?? '', ...node.aliases].some(value => value.toLowerCase().includes(normalizedSearch)))
  }, [scoped.nodes, normalizedSearch])
  const visibleIdSet = useMemo(() => new Set(visibleNodes.map(node => node.pageId)), [visibleNodes])
  const visibleLinks = useMemo(() => scoped.links.filter(link => visibleIdSet.has(link.source) && visibleIdSet.has(link.target)), [scoped.links, visibleIdSet])
  const visibleEdges = useMemo(() => {
    const aux: ViewLink[] = []
    const real: ViewLink[] = []
    for (const link of visibleLinks) {
      if (link.source === link.target) continue
      if (link.aux) aux.push(link)
      else real.push(link)
    }
    return { aux, real }
  }, [visibleLinks])
  const orderedNodes = useMemo(
    () => [...visibleNodes].sort((a, b) => Number(a.pageId === selectedPageId) - Number(b.pageId === selectedPageId)),
    [visibleNodes, selectedPageId],
  )
  const neighborIds = useMemo(() => {
    const map = new Map<string, Set<string>>()
    for (const link of visibleLinks) {
      const from = map.get(link.source) ?? new Set<string>()
      const to = map.get(link.target) ?? new Set<string>()
      from.add(link.target); to.add(link.source)
      map.set(link.source, from); map.set(link.target, to)
    }
    return map
  }, [visibleLinks])
  const activeId = hoveredId !== undefined && visibleIdSet.has(hoveredId) ? hoveredId : undefined
  const activeNeighbors = useMemo(() => {
    if (activeId === undefined) return undefined
    return new Set<string>([activeId, ...(neighborIds.get(activeId) ?? [])])
  }, [activeId, neighborIds])
  const activeNode = activeId === undefined ? undefined : visibleNodes.find(node => node.pageId === activeId)
  const colorByKind = useMemo(() => {
    const map: Record<string, string> = {}
    for (const item of graph?.kinds ?? []) map[item.kind] = colorForKind(item.kind, graph?.kinds ?? [])
    return map
  }, [graph])
  const handleOpenPage = useCallback((pageId: string) => { onOpenPage(pageId) }, [onOpenPage])
  const cbGlobal = useCallback(() => setLocalMode(false), [])
  const cbLocal = useCallback(() => setLocalMode(true), [])
  const cbDepth = useCallback((next: number) => setDepth(next), [])
  const cbSearch = useCallback((value: string) => setSearch(value), [])
  const cbShowOrphans = useCallback((next: boolean) => setShowOrphans(next), [])
  const cbShowFolderLinks = useCallback((next: boolean) => setShowFolderLinks(next), [])

  const toggleKind = useCallback((kind: string): void => {
    setHiddenKinds(current => current.includes(kind) ? current.filter(item => item !== kind) : [...current, kind])
  }, [])

  const zoomBy = (factor: number): void => {
    commitViewport({ ...viewportRef.current, zoom: clampZoom(viewportRef.current.zoom * factor) })
  }
  const fitView = (): void => commitViewport(INITIAL_VIEWPORT)

  const hasVisibleNodes = visibleNodes.length > 0
  // Pan/zoom writes viewBox straight to the SVG at most once per frame via rAF,
  // avoiding React re-renders (and label/edge reconciliation) on every move.
  const applyViewBox = useCallback((vp: Viewport): void => {
    svgRef.current?.setAttribute('viewBox', viewBoxString(vp))
  }, [])
  const scheduleViewport = useCallback((next: Viewport): void => {
    viewportRef.current = next
    if (rafRef.current !== null) cancelFrame(rafRef.current)
    rafRef.current = scheduleFrame(() => {
      rafRef.current = null
      applyViewBox(viewportRef.current)
    })
  }, [applyViewBox])
  const commitViewport = (next: Viewport): void => {
    scheduleViewport(next)
    setViewport(next)
  }
  useLayoutEffect(() => {
    applyViewBox(viewportRef.current)
  }, [layout.width, layout.height, hasVisibleNodes, applyViewBox])
  useEffect(() => () => {
    if (rafRef.current !== null) cancelFrame(rafRef.current)
    if (wheelTimerRef.current !== null) clearTimeout(wheelTimerRef.current)
  }, [])

  useEffect(() => {
    const svg = svgRef.current
    if (svg === null) return
    const listener = (event: WheelEvent): void => {
      event.preventDefault()
      const current = viewportRef.current
      const next = { ...current, zoom: clampZoom(current.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15)) }
      scheduleViewport(next)
      if (wheelTimerRef.current !== null) clearTimeout(wheelTimerRef.current)
      wheelTimerRef.current = setTimeout(() => {
        wheelTimerRef.current = null
        setViewport(viewportRef.current)
      }, 80)
    }
    svg.addEventListener('wheel', listener, { passive: false })
    return () => { svg.removeEventListener('wheel', listener) }
  }, [hasVisibleNodes, scheduleViewport])
  const shortTitle = (title: string): string => title.length > 22 ? `${title.slice(0, 21)}…` : title
  const labelItems = useMemo(() => {
    const scaleFactor = Math.sqrt(viewport.zoom)
    // Budget grows with zoom so overview stays clean and zoom-in reveals names.
    const budget = visibleNodes.length <= 22 ? visibleNodes.length : Math.min(visibleNodes.length, Math.round(14 * Math.pow(viewport.zoom, 1.5)))
    const candidates: { id: string; text: string; x: number; y: number; priority: number }[] = []
    const sortedByDegree = [...visibleNodes].sort((a, b) => b.degree - a.degree || a.title.localeCompare(b.title))
    const rankById = new Map<string, number>()
    for (let i = 0; i < sortedByDegree.length; i++) rankById.set(sortedByDegree[i]!.pageId, i)
    for (const node of visibleNodes) {
      const point = layout.points[node.pageId]
      if (!point) continue
      const isSelected = node.pageId === selectedPageId
      const isActive = node.pageId === activeId
      const isNeighborOfActive = activeNeighbors?.has(node.pageId) === true
      const isSearchHit = normalizedSearch !== ''
      let priority = 0
      if (isSelected) priority = 1000
      else if (isActive) priority = 950
      else if (isSearchHit) priority = 900
      else if (isNeighborOfActive) priority = 700
      else if (node.kind === 'index') priority = 600
      else {
        const rank = rankById.get(node.pageId) ?? Number.MAX_SAFE_INTEGER
        if (rank >= budget) continue
        priority = 400 - rank
      }
      const full = isSelected ? (node.title.length > 28 ? node.title.slice(0, 27) + '…' : node.title) : shortTitle(node.title)
      const y = isSelected ? point.y - point.radius - 10 : point.y + point.radius + 16
      candidates.push({ id: node.pageId, text: full, x: point.x, y, priority })
    }
    return placeLabels(candidates, scaleFactor)
  }, [visibleNodes, layout.points, selectedPageId, activeId, activeNeighbors, normalizedSearch, viewport.zoom])
  const nodeAlpha = (node: GraphNode): number => activeNeighbors === undefined ? 1 : activeNeighbors.has(node.pageId) ? 1 : 0.16

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0 || event.target !== event.currentTarget) return
    const vp = viewportRef.current
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: vp.x, originY: vp.y }
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* pointer capture is optional */ }
    }
  }
  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>): void => {
    const current = drag.current
    if (current === null || current.pointerId !== event.pointerId) return
    const target = event.currentTarget
    if (target === null) return
    const width = target.clientWidth || GRAPH_WIDTH
    const height = target.clientHeight || GRAPH_HEIGHT
    const vp = viewportRef.current
    const scaleX = (GRAPH_WIDTH / vp.zoom) / width
    const scaleY = (GRAPH_HEIGHT / vp.zoom) / height
    const nextX = current.originX - (event.clientX - current.startX) * scaleX
    const nextY = current.originY - (event.clientY - current.startY) * scaleY
    scheduleViewport({ ...vp, x: nextX, y: nextY })
  }
  const onPointerEnd = (): void => {
    if (drag.current === null) return
    drag.current = null
    setViewport(viewportRef.current)
  }

  // Delegated hover/click handlers keep per-node components free of inline closures.
  const onGraphOver = (event: React.MouseEvent<SVGSVGElement>): void => {
    if (drag.current !== null) return
    const id = findGraphNodeId(event.target)
    if (id !== undefined && id !== hoveredRef.current) {
      hoveredRef.current = id
      setHoveredId(id)
    }
  }
  const onGraphOut = (event: React.MouseEvent<SVGSVGElement>): void => {
    const from = findGraphNodeId(event.target)
    if (from === undefined) return
    const to = findGraphNodeId(event.relatedTarget)
    if (to === from) return
    if (hoveredRef.current === from) {
      hoveredRef.current = to
      setHoveredId(to)
    }
  }
  const onGraphClick = (event: React.MouseEvent<SVGSVGElement>): void => {
    const id = findGraphNodeId(event.target)
    if (id !== undefined) handleOpenPage(id)
  }
  const onGraphKeyDown = (event: React.KeyboardEvent<SVGSVGElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const id = findGraphNodeId(event.target)
    if (id !== undefined) {
      event.preventDefault()
      handleOpenPage(id)
    }
  }
  const ariaByNode = useMemo(() => {
    const map = new Map<string, string>()
    for (const node of visibleNodes) {
      const kkey = kindKeyOf(node)
      map.set(node.pageId, filled(t('graphNodeAria'), { title: node.title, kind: kindLabel(kkey, t), degree: node.degree }))
    }
    return map
  }, [visibleNodes, t])
  const edgePaths = useMemo(
    () => buildEdgePaths(visibleEdges.aux, visibleEdges.real, layout.points, activeId),
    [visibleEdges, layout.points, activeId],
  )

  return (
    <section style={styles.shell} aria-busy={busy ? true : undefined} aria-label={t('viewGraph')}>
      <style>{GRAPH_CSS}</style>
      <GraphToolbar
        localMode={localMode} focusAvailable={focusAvailable} depth={depth} search={search}
        visibleNodes={visibleNodes} matchCount={visibleNodes.length} t={t}
        onGlobal={cbGlobal} onLocal={cbLocal} onDepth={cbDepth} onSearch={cbSearch} onOpenPage={handleOpenPage}
      />

      {loadError !== undefined ? (
        <div role="alert" style={styles.error}>
          <span>{t('graphFailed')}: {loadError}</span>
          <button type="button" style={styles.buttonSmall} onClick={() => { void loadGraph() }}>{t('pickerRetry')}</button>
        </div>
      ) : null}

      {busy ? (
        <div role="status" aria-live="polite" style={styles.centered}>{t('graphLoading')}</div>
      ) : graph === undefined ? null : (
        <div className="vicissitude-plume-graph-layout">
          <GraphSidebar
            graph={graph} hiddenSet={hiddenSet} showOrphans={showOrphans} showFolderLinks={showFolderLinks}
            includeArchived={includeArchived} colorByKind={colorByKind} localMode={localMode && focusAvailable}
            focusTitle={graph.nodes.find(node => node.pageId === selectedPageId)?.title ?? ''} t={t}
            onToggleKind={toggleKind} onShowOrphans={cbShowOrphans} onShowFolderLinks={cbShowFolderLinks} onChangeArchived={onChangeArchived}
          />

          <div style={styles.stageCard}>
            <div className="vicissitude-plume-graph-stage">
              {visibleNodes.length === 0 ? (
                <div style={styles.centered}>{localMode && !focusAvailable ? t('graphNoFocus') : t('graphNoNodes')}</div>
              ) : (
                <svg
                  ref={svgRef}
                  className="vicissitude-plume-graph-svg"
                  role="img"
                  aria-label={filled(t('graphAriaLabel'), { pages: visibleNodes.length, links: visibleLinks.filter(link => !link.aux).length })}
                  onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
                  onMouseOver={onGraphOver} onMouseOut={onGraphOut}
                  onMouseLeave={() => { if (hoveredRef.current !== undefined) { hoveredRef.current = undefined; setHoveredId(undefined) } }}
                  onClick={onGraphClick} onKeyDown={onGraphKeyDown}
                >
                  <g aria-label={t('graphRealTag')}>
                    {edgePaths.map(p => (
                      <path
                        key={p.key}
                        className={p.aux ? 'vicissitude-plume-edge-aux' : 'vicissitude-plume-edge-real'}
                        data-link-count={p.count}
                        d={p.d}
                        fill="none"
                        stroke={p.aux ? 'var(--dsw-alias-border-l2, var(--dsw-alias-border-l3))' : 'var(--dsw-alias-label-secondary)'}
                        strokeWidth={p.strokeWidth}
                        strokeDasharray={p.aux ? '3 4' : undefined}
                        strokeOpacity={p.strokeOpacity}
                        pointerEvents="none"
                      />
                    ))}
                  </g>
                  <g>
                    {orderedNodes.map(node => {
                      const point = layout.points[node.pageId]
                      if (point === undefined) return null
                      const kkey = kindKeyOf(node)
                      const color = colorByKind[kkey] ?? '#98a2b3'
                      return (
                        <GraphNodeMark
                          key={node.pageId}
                          pageId={node.pageId} x={point.x} y={point.y} radius={point.radius} color={color}
                          selected={node.pageId === selectedPageId} alpha={nodeAlpha(node)} title={node.title}
                          ariaLabel={ariaByNode.get(node.pageId) ?? node.title}
                        />
                      )
                    })}
                  </g>
                  <g className="vicissitude-plume-graph-labels" pointerEvents="none">
                    {labelItems.map(item => (
                      <text key={'label-' + item.id} x={layout.points[item.id]!.x} textAnchor="middle" y={item.y} fontSize={item.fontSize} fontWeight={item.id === selectedPageId ? 600 : 400} fill="var(--dsw-alias-label-primary)" style={{ paintOrder: 'stroke', stroke: 'var(--dsw-alias-bg-module-platform)', strokeWidth: 3.5, strokeLinejoin: 'round' }}>{item.text}</text>
                    ))}
                  </g>
                </svg>
              )}
              <div className="vicissitude-plume-graph-zoom" style={styles.zoom}>
                <button type="button" style={styles.buttonSmall} aria-label={t('graphZoomOut')} onClick={() => zoomBy(1 / 1.25)}>−</button>
                <span style={styles.zoomValue} role="status" aria-live="polite">{String(Math.round(viewport.zoom * 100))}%</span>
                <button type="button" style={styles.buttonSmall} aria-label={t('graphZoomIn')} onClick={() => zoomBy(1.25)}>+</button>
                <button type="button" style={styles.buttonSmall} onClick={fitView}>{t('graphFit')}</button>
              </div>
            </div>
            <div style={styles.footer} role="status" aria-live="polite">
              {activeNode === undefined ? <span>{t('graphHoverHint')}</span> : (
                <>
                  <span style={styles.footerTitle}>{activeNode.title}</span>
                  <span>{kindLabel(kindKeyOf(activeNode), t)}</span>
                  <span>{filled(t('graphDegree'), { degree: activeNode.degree, in: activeNode.inDegree, out: activeNode.outDegree })}</span>
                  <span>{filled(t('graphSourceCount'), { count: activeNode.sourceCount })}</span>
                </>
              )}
              {activeNode !== undefined && activeId !== undefined ? <button type="button" style={styles.buttonSmall} onClick={() => onOpenPage(activeNode.pageId)}>{t('graphOpenPage')}</button> : null}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
