/**
 * Read-only knowledge-graph view for the Wiki browser. Renders pages as
 * kind-colored SVG nodes with real wikilink edges; hover highlights neighbors,
 * click opens the page. Optional same-folder helper lines are dashed and
 * clearly non-referential. No external graph library and no writes.
 * @module @trisetide/vicissitude-plume/client/WikiGraph
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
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
    setLocalMode(false); setDepth(1); setViewport(INITIAL_VIEWPORT); setHoveredId(undefined)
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

  const toggleKind = (kind: string): void => {
    setHiddenKinds(current => current.includes(kind) ? current.filter(item => item !== kind) : [...current, kind])
  }

  const zoomBy = (factor: number): void => {
    setViewport(prev => ({ ...prev, zoom: clampZoom(prev.zoom * factor) }))
  }
  const fitView = (): void => setViewport(INITIAL_VIEWPORT)

  const hasVisibleNodes = visibleNodes.length > 0
  useEffect(() => {
    const svg = svgRef.current
    if (svg === null) return
    const listener = (event: WheelEvent): void => {
      event.preventDefault()
      setViewport(prev => ({ ...prev, zoom: clampZoom(prev.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15)) }))
    }
    svg.addEventListener('wheel', listener, { passive: false })
    return () => { svg.removeEventListener('wheel', listener) }
  }, [graph, hasVisibleNodes])
  const viewWidth = layout.width / viewport.zoom
  const viewHeight = layout.height / viewport.zoom
  const viewBox = `${String((layout.width - viewWidth) / 2 + viewport.x)} ${String((layout.height - viewHeight) / 2 + viewport.y)} ${String(viewWidth)} ${String(viewHeight)}`
  const shortTitle = (title: string): string => title.length > 22 ? `${title.slice(0, 21)}…` : title
  const labelItems = useMemo(() => {
    const scaleFactor = Math.sqrt(viewport.zoom)
    // Budget grows with zoom so overview stays clean and zoom-in reveals names.
    const budget = visibleNodes.length <= 22 ? visibleNodes.length : Math.min(visibleNodes.length, Math.round(14 * Math.pow(viewport.zoom, 1.5)))
    const candidates: { id: string; text: string; x: number; y: number; priority: number }[] = []
    const sortedByDegree = [...visibleNodes].sort((a, b) => b.degree - a.degree || a.title.localeCompare(b.title))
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
        const rank = sortedByDegree.findIndex(n => n.pageId === node.pageId)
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
  const edgeAlpha = (link: ViewLink): number => {
    if (activeId !== undefined) return link.source === activeId || link.target === activeId ? (link.aux ? 0.7 : 0.95) : (link.aux ? 0.04 : 0.1)
    return link.aux ? 0.28 : 0.42
  }

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0 || event.target !== event.currentTarget) return
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: viewport.x, originY: viewport.y }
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
    const scaleX = viewWidth / width
    const scaleY = viewHeight / height
    const nextX = current.originX - (event.clientX - current.startX) * scaleX
    const nextY = current.originY - (event.clientY - current.startY) * scaleY
    setViewport(prev => ({ ...prev, x: nextX, y: nextY }))
  }
  const onPointerEnd = (): void => { drag.current = null }

  return (
    <section style={styles.shell} aria-busy={busy ? true : undefined} aria-label={t('viewGraph')}>
      <style>{GRAPH_CSS}</style>
      <div style={styles.toolbar}>
        <div style={styles.group} role="group" aria-label={t('graphFilters')}>
          <button type="button" style={{ ...styles.button, ...(localMode ? {} : styles.activeButton) }} aria-pressed={!localMode} onClick={() => setLocalMode(false)}>{t('graphGlobal')}</button>
          <button type="button" style={{ ...styles.button, ...(localMode ? styles.activeButton : {}) }} aria-pressed={localMode} disabled={!focusAvailable} onClick={() => setLocalMode(true)}>{t('graphLocal')}</button>
          <label style={styles.caption}>{t('graphDepth')} <select aria-label={t('graphDepth')} style={styles.select} value={String(depth)} disabled={!focusAvailable} onChange={event => setDepth(Number(event.target.value) || 1)}>
            <option value="1">1</option><option value="2">2</option><option value="3">3</option>
          </select></label>
        </div>
        <input type="search" aria-label={t('graphSearchPlaceholder')} placeholder={t('graphSearchPlaceholder')} style={styles.input} value={search} onChange={event => setSearch(event.target.value)} />
        <label style={styles.caption}>{t('graphJump')} <select aria-label={t('graphJump')} style={styles.select} value="" disabled={visibleNodes.length === 0} onChange={event => { if (event.target.value !== '') onOpenPage(event.target.value) }}>
          <option value="">—</option>
          {visibleNodes.map(node => <option key={node.pageId} value={node.pageId}>{node.title}</option>)}
        </select></label>
        {normalizedSearch !== '' ? <span style={styles.caption}>{filled(t('graphSearchMatches'), { count: visibleNodes.length })}</span> : null}
      </div>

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
                  <input type="checkbox" checked={!hiddenSet.has(item.kind)} onChange={() => toggleKind(item.kind)} aria-label={filled(t('graphKindToggle'), { kind: kindLabel(item.kind, t) })} />
                  <span style={{ ...styles.dot, background: colorByKind[item.kind] ?? '#98a2b3' }} />
                  <span>{kindLabel(item.kind, t)} ({item.count})</span>
                </label>
              ))}
            </div>
            <div style={styles.divider} />
            <label style={styles.check}><input type="checkbox" checked={showOrphans} onChange={event => setShowOrphans(event.target.checked)} /><span>{t('graphShowOrphans')}</span></label>
            <label style={styles.check}><input type="checkbox" checked={showFolderLinks} onChange={event => setShowFolderLinks(event.target.checked)} /><span>{t('graphShowFolderLinks')}</span></label>
            <label style={styles.check}><input type="checkbox" checked={includeArchived} onChange={event => onChangeArchived(event.target.checked)} /><span>{t('includeArchived')}</span></label>
            {showFolderLinks ? <p style={styles.muted}>{t('graphFolderLegend')}</p> : null}
            <div style={styles.divider} />
            <p style={styles.muted}>{t('graphHoverHint')}</p>
            {localMode && focusAvailable ? <p style={styles.muted}>{filled(t('graphFocus'), { title: graph.nodes.find(node => node.pageId === selectedPageId)?.title ?? '' })}</p> : null}
          </aside>

          <div style={styles.stageCard}>
            <div className="vicissitude-plume-graph-stage">
              {visibleNodes.length === 0 ? (
                <div style={styles.centered}>{localMode && !focusAvailable ? t('graphNoFocus') : t('graphNoNodes')}</div>
              ) : (
                <svg
                  ref={svgRef}
                  className="vicissitude-plume-graph-svg"
                  viewBox={viewBox}
                  role="img"
                  aria-label={filled(t('graphAriaLabel'), { pages: visibleNodes.length, links: visibleLinks.filter(link => !link.aux).length })}
                  onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
                  onMouseLeave={() => setHoveredId(undefined)}
                >
                  <g aria-label={t('graphRealTag')}>
                    {visibleLinks.filter(link => link.aux).map(link => {
                      const from = layout.points[link.source]; const to = layout.points[link.target]
                      if (from === undefined || to === undefined) return null
                      return <line key={'aux-' + link.source + '-' + link.target} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--dsw-alias-border-l2, var(--dsw-alias-border-l3))" strokeWidth={1} strokeDasharray="3 4" opacity={edgeAlpha(link)} pointerEvents="none" />
                    })}
                    {visibleLinks.filter(link => !link.aux).map(link => {
                      const from = layout.points[link.source]; const to = layout.points[link.target]
                      if (from === undefined || to === undefined || link.source === link.target) return null
                      return <line key={'real-' + link.source + '-' + link.target + '-' + link.label} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--dsw-alias-label-secondary)" strokeWidth={activeId !== undefined && (link.source === activeId || link.target === activeId) ? 1.8 : 1.1} opacity={edgeAlpha(link)} pointerEvents="none" />
                    })}
                  </g>
                  <g>
                    {[...visibleNodes].sort((a, b) => Number(a.pageId === selectedPageId) - Number(b.pageId === selectedPageId)).map(node => {
                      const point = layout.points[node.pageId]
                      if (point === undefined) return null
                      const kkey = kindKeyOf(node)
                      const color = colorByKind[kkey] ?? '#98a2b3'
                      const isSelected = node.pageId === selectedPageId
                      return (
                        <g key={node.pageId} className="vicissitude-plume-graph-node" data-graph-node={node.pageId} role="button" tabIndex={0}
                          aria-label={filled(t('graphNodeAria'), { title: node.title, kind: kindLabel(kkey, t), degree: node.degree })}
                          transform={`translate(${String(point.x)} ${String(point.y)})`} opacity={nodeAlpha(node)}
                          onMouseEnter={() => setHoveredId(node.pageId)} onMouseLeave={() => setHoveredId(current => current === node.pageId ? undefined : current)}
                          onClick={() => onOpenPage(node.pageId)}
                          onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpenPage(node.pageId) } }}>
                          <title>{node.title}</title>
                          <circle r={point.radius} fill={color} stroke={isSelected ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-bg-module-platform)'} strokeWidth={isSelected ? 2.5 : 1.2} />
                        </g>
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
