/**
 * Read-only Wiki browser main panel: search, Markdown reading, links/backlinks,
 * sources, version history with diffs, and lint. All data comes from Host RPC.
 * @module @trisetide/vicissitude-plume/client/WikiBrowserPage
 */

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { MarkdownText, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  HistoryResult, HostSnapshot, LintResult, PageRead, PageSummary, RepoView, SearchItem,
  SourceRead, VicissitudePlumeApi,
} from './api.ts'
import { messageOf, REPO_STATUS_KEYS } from './api.ts'
import { notifyChanged, subscribeChanged } from './events.ts'
import { WikiGraphView } from './WikiGraph.tsx'

export interface WikiBrowserInjected { readonly api: VicissitudePlumeApi }
export type WikiBrowserProps = PropsRuntime<'main'> & PropsLocale<'vicissitudePlume'> & InjectFace<WikiBrowserInjected>

type FailureKind = 'repos' | 'list' | 'page' | 'source' | 'history' | 'lint' | 'pull'
interface UiFailure { readonly kind: FailureKind; readonly message: string }

const BROWSER_CSS = [
  '.vicissitude-plume-browser-layout { display: grid; grid-template-columns: minmax(260px, 320px) minmax(0, 1fr); gap: 20px; align-items: start; min-width: 0; }',
  '.vicissitude-plume-browser-list { position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow-y: auto; scrollbar-gutter: stable; }',
  '.vicissitude-plume-browser-snippet { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }',
  '.vicissitude-plume-browser-markdown { min-width: 0; max-width: 84ch; overflow-wrap: anywhere; }',
  '.vicissitude-plume-browser-page button:focus-visible, .vicissitude-plume-browser-page summary:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }',
  '@media (max-width: 860px) {',
  '  .vicissitude-plume-browser-layout { grid-template-columns: minmax(0, 1fr); }',
  '  .vicissitude-plume-browser-list { position: static; max-height: none; overflow-y: visible; }',
  '}',
].join('\n')

const styles: Record<string, CSSProperties> = {
  page: { display: 'flex', flexDirection: 'column', flex: '1 1 auto', width: '100%', height: '100%', minWidth: 0, minHeight: 0, overflow: 'hidden', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', fontSize: '14px', lineHeight: '1.6' },
  scroll: { flex: '1 1 auto', minHeight: 0, width: '100%', overflowY: 'auto', overflowX: 'hidden' },
  content: { boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: '16px', width: '100%', maxWidth: '1500px', minHeight: '100%', margin: '0 auto', padding: '24px clamp(20px, 3vw, 40px) 56px', paddingTop: 'calc(24px + var(--dsh-frame-top-clearance, 0px))' },
  header: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: '16px 24px' },
  headingText: { flex: '1 1 360px', minWidth: 0 },
  title: { margin: 0, fontSize: '22px', lineHeight: '30px', fontWeight: 600 },
  subtitle: { margin: '4px 0 0', maxWidth: '90ch', fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' },
  viewTabs: { display: 'inline-flex', gap: '2px', marginTop: '10px', padding: '2px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)', background: 'var(--dsw-alias-bg-module-platform)' },
  viewTab: { padding: '4px 12px', fontSize: '12px', lineHeight: '18px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary)', background: 'transparent', border: 'none', borderRadius: 'var(--dsw-radius-sm)' },
  viewTabActive: { background: 'var(--dsw-alias-bg-layer-3)', color: 'var(--dsw-alias-label-primary)', fontWeight: 600 },
  repoSelectLabel: { display: 'flex', flexDirection: 'column', gap: '4px', flex: '0 1 260px', minWidth: '200px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
  repoSelectCaption: { lineHeight: '18px' },
  select: { boxSizing: 'border-box', width: '100%', height: '32px', padding: '0 8px', fontSize: '13px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-module-platform)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  repoMeta: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', marginTop: '-4px' },
  chip: { display: 'inline-flex', alignItems: 'center', padding: '1px 8px', fontSize: '11px', lineHeight: '18px', borderRadius: '999px', background: 'var(--dsw-alias-bg-layer-3)', color: 'var(--dsw-alias-label-secondary)' },
  mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
  errorBanner: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '8px 12px', border: '0.5px solid var(--dsw-alias-state-error-primary)', borderRadius: 'var(--dsw-radius-sm)', background: 'var(--dsw-alias-bg-module-platform)', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)' },
  errorText: { minWidth: 0, overflowWrap: 'anywhere' },
  statusBlock: { padding: '24px', textAlign: 'center', fontSize: '13px', color: 'var(--dsw-alias-label-secondary)' },
  emptyState: { margin: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', padding: '28px 20px', border: '0.5px dashed var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', textAlign: 'center', fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-tertiary)' },
  emptyTitle: { margin: 0 },
  layout: { minWidth: 0 },
  listColumn: { minWidth: 0 },
  listCard: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '14px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)' },
  searchForm: { display: 'flex', flexWrap: 'wrap', gap: '6px', minWidth: 0 },
  input: { boxSizing: 'border-box', flex: '1 1 140px', minWidth: 0, height: '32px', padding: '0 8px', fontSize: '13px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  button: { flex: 'none', padding: '5px 10px', fontSize: '12px', lineHeight: '18px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  buttonSmall: { flex: 'none', padding: '3px 8px', fontSize: '11px', lineHeight: '17px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  listToolbar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
  check: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer' },
  listHeading: { margin: 0, fontSize: '13px', lineHeight: '20px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
  statusText: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
  muted: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '6px' },
  pageButton: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px', width: '100%', textAlign: 'left', padding: '8px 10px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', borderWidth: '0.5px', borderStyle: 'solid', borderColor: 'transparent', borderRadius: 'var(--dsw-radius-sm)' },
  pageButtonSelected: { background: 'var(--dsw-alias-bg-layer-3)', borderColor: 'var(--dsw-alias-state-business-primary)' },
  pageTitle: { fontSize: '13px', lineHeight: '20px', fontWeight: 600 },
  pageMeta: { fontSize: '11px', lineHeight: '17px', color: 'var(--dsw-alias-label-tertiary)', overflowWrap: 'anywhere' },
  snippet: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
  matchMeta: { fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)' },
  detailColumn: { display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 },
  reader: { display: 'flex', flexDirection: 'column', gap: '16px', padding: '20px 24px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)', minWidth: 0 },
  readerHeader: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 },
  readerTitleRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', minWidth: 0 },
  readerTitle: { margin: 0, minWidth: 0, fontSize: '20px', lineHeight: '28px', fontWeight: 600, overflowWrap: 'anywhere' },
  readerSubRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', fontSize: '12px' },
  path: { margin: 0, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
  oldBanner: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '8px 10px', borderRadius: 'var(--dsw-radius-sm)', background: 'var(--dsw-alias-bg-layer-3)', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
  moreRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  details: { borderTop: '0.5px solid var(--dsw-alias-border-l3)', paddingTop: '10px' },
  summary: { cursor: 'pointer', fontSize: '12px', lineHeight: '18px', fontWeight: 500, color: 'var(--dsw-alias-label-secondary)' },
  summaryStrong: { cursor: 'pointer', fontSize: '13px', lineHeight: '20px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' },
  metaList: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px 16px', margin: '10px 0 0' },
  metaEntry: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  metaTerm: { margin: 0, fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)' },
  metaValue: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', overflowWrap: 'anywhere' },
  relations: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' },
  relationSection: { display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0, padding: '12px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)', background: 'var(--dsw-alias-bg-base)' },
  relationHeader: { display: 'flex', alignItems: 'center', gap: '6px' },
  relationTitle: { margin: 0, fontSize: '12px', lineHeight: '18px', fontWeight: 600 },
  countBadge: { fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)' },
  relationList: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '4px' },
  jumpItem: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '1px', width: '100%', textAlign: 'left', padding: '5px 7px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'transparent', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)', fontSize: '12px', lineHeight: '18px' },
  jumpItemDisabled: { cursor: 'not-allowed', opacity: 0.55 },
  jumpSecondary: { fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)', overflowWrap: 'anywhere' },
  historyToolbar: { display: 'flex', justifyContent: 'flex-start' },
  card: { display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0, padding: '18px 20px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)' },
  cardHeader: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
  cardTitle: { margin: 0, fontSize: '14px', lineHeight: '20px', fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' },
  metaText: { margin: 0, display: 'flex', flexWrap: 'wrap', gap: '6px 10px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)', overflowWrap: 'anywhere' },
  chipRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' },
  codeBlock: { margin: '8px 0 0', padding: '10px', fontSize: '11px', lineHeight: '17px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: 'var(--dsw-alias-bg-base)', borderRadius: 'var(--dsw-radius-sm)', maxHeight: '360px', overflow: 'auto', color: 'var(--dsw-alias-label-secondary)' },
  historyList: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '10px' },
  historyItem: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 12px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)', background: 'var(--dsw-alias-bg-base)' },
  historySubject: { fontSize: '13px', lineHeight: '20px', fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' },
  historyActions: { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  diff: { marginTop: '2px' },
  lintBody: { display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' },
  toolbarRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  issueError: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-state-error-primary)', overflowWrap: 'anywhere' },
  issueText: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' },
  lintList: { display: 'flex', flexDirection: 'column', gap: '6px' },
  subheading: { margin: '8px 0 0', fontSize: '12px', lineHeight: '18px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
  secondaryCard: { padding: '12px 16px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)' },
}

function matchText(item: SearchItem): string {
  return [item.kind ?? '', item.status, ...item.matches].filter(part => part !== '').join(' · ')
}

/** Read-only browser over Host RPC. */
export function WikiBrowserPage({ api, t }: WikiBrowserProps): ReactNode {
  const [snapshot, setSnapshot] = useState<HostSnapshot>()
  const [repoId, setRepoId] = useState('')
  const [branch, setBranch] = useState('')
  const repoIdRef = useRef('')
  repoIdRef.current = repoId
  const branchRef = useRef('')
  branchRef.current = branch
  const branchTouched = useRef(false)
  const activeBranch = branch !== '' ? branch : (snapshot?.repos.find(repo => repo.repoId === repoId)?.branch ?? '')
  const [query, setQuery] = useState('')
  const [includeArchived, setIncludeArchived] = useState(false)
  const includeArchivedRef = useRef(includeArchived)
  includeArchivedRef.current = includeArchived
  const [pages, setPages] = useState<readonly PageSummary[]>([])
  const [targetHead, setTargetHead] = useState<string>()
  const [results, setResults] = useState<readonly SearchItem[]>()
  const [indexNote, setIndexNote] = useState<'fresh' | 'rebuilt'>()
  const [selectedPageId, setSelectedPageId] = useState<string>()
  const [pageRead, setPageRead] = useState<PageRead>()
  const [sourceRead, setSourceRead] = useState<SourceRead>()
  const [history, setHistory] = useState<HistoryResult>()
  const [historyOffset, setHistoryOffset] = useState(0)
  const [lint, setLint] = useState<LintResult>()
  const [listBusy, setListBusy] = useState<'browse' | 'search' | undefined>()
  const [pageBusy, setPageBusy] = useState<'page' | 'more' | 'source' | undefined>()
  const [historyBusy, setHistoryBusy] = useState(false)
  const [lintBusy, setLintBusy] = useState(false)
  const [pullBusy, setPullBusy] = useState(false)
  const [pullNotice, setPullNotice] = useState<string>()
  const [viewMode, setViewMode] = useState<'page' | 'graph'>('page')
  const [failure, setFailure] = useState<UiFailure>()
  const mounted = useRef(true)
  const listAbort = useRef<AbortController | null>(null)
  const listSeq = useRef(0)
  const readAbort = useRef<AbortController | null>(null)
  const readSeq = useRef(0)
  const historyAbort = useRef<AbortController | null>(null)
  const historySeq = useRef(0)
  const lintAbort = useRef<AbortController | null>(null)
  const lintSeq = useRef(0)
  const lastSourceId = useRef<string | undefined>(undefined)
  const pullAbort = useRef<AbortController | null>(null)
  const pullBusyRef = useRef(false)

  const loadRepos = useCallback(async (signal?: AbortSignal): Promise<void> => {
    try {
      const next = await api.state(signal ?? new AbortController().signal)
      if (!mounted.current || signal?.aborted) return
      setSnapshot(next)
      setFailure(current => current?.kind === 'repos' ? undefined : current)
      const current = repoIdRef.current
      const chosen = current !== '' && next.repos.some(repo => repo.repoId === current)
        ? current
        : next.repos.find(repo => repo.ready)?.repoId ?? next.repos[0]?.repoId ?? ''
      const chosenRepo = next.repos.find(repo => repo.repoId === chosen)
      setRepoId(chosen)
      const defaultBranch = chosenRepo?.branch ?? ''
      if (chosen !== current) {
        branchTouched.current = false
        setBranch(defaultBranch)
      } else if (branchTouched.current) {
        const previous = branchRef.current
        const available = chosenRepo?.availableBranches ?? []
        if (previous === '' || (available.length > 0 && !available.includes(previous))) {
          branchTouched.current = false
          setBranch(defaultBranch)
        }
      } else {
        setBranch(defaultBranch)
      }
    } catch (cause: unknown) {
      if (!mounted.current || signal?.aborted) return
      setFailure({ kind: 'repos', message: messageOf(cause) })
    }
  }, [api])

  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    void loadRepos(controller.signal)
    const unsubscribe = subscribeChanged(() => { void loadRepos() })
    const onFocus = (): void => { void loadRepos() }
    window.addEventListener('focus', onFocus)
    return () => {
      mounted.current = false
      controller.abort()
      unsubscribe()
      window.removeEventListener('focus', onFocus)
      listAbort.current?.abort()
      readAbort.current?.abort()
      historyAbort.current?.abort()
      lintAbort.current?.abort()
      pullAbort.current?.abort()
    }
  }, [loadRepos])

  const runList = useCallback(async (
    kind: 'browse' | 'search', targetRepo: string, targetBranch: string, archived: boolean, searchQuery: string,
  ): Promise<void> => {
    if (targetRepo === '' || targetBranch === '') return
    listAbort.current?.abort()
    const controller = new AbortController()
    listAbort.current = controller
    const seq = ++listSeq.current
    setListBusy(kind)
    setFailure(current => current?.kind === 'list' ? undefined : current)
    try {
      if (kind === 'search') {
        const response = await api.search({ repoId: targetRepo, branch: targetBranch, query: searchQuery, includeArchived: archived }, controller.signal)
        if (controller.signal.aborted || seq !== listSeq.current) return
        setResults(response.items)
        setIndexNote(response.index.status)
        setTargetHead(response.head)
      } else {
        const response = await api.browse({ repoId: targetRepo, branch: targetBranch, includeArchived: archived }, controller.signal)
        if (controller.signal.aborted || seq !== listSeq.current) return
        setPages(response.pages)
        setResults(undefined)
        setTargetHead(response.head)
      }
    } catch (cause: unknown) {
      if (controller.signal.aborted || seq !== listSeq.current) return
      setFailure({ kind: 'list', message: messageOf(cause) })
    } finally {
      if (seq === listSeq.current) setListBusy(undefined)
    }
  }, [api])

  useEffect(() => {
    listAbort.current?.abort()
    readAbort.current?.abort()
    historyAbort.current?.abort()
    lintAbort.current?.abort()
    listSeq.current += 1
    readSeq.current += 1
    historySeq.current += 1
    lintSeq.current += 1
    setPages([])
    setTargetHead(undefined)
    setResults(undefined)
    setIndexNote(undefined)
    setQuery('')
    setSelectedPageId(undefined)
    setPageRead(undefined)
    setSourceRead(undefined)
    setHistory(undefined)
    setHistoryOffset(0)
    setLint(undefined)
    setListBusy(undefined)
    setPageBusy(undefined)
    setHistoryBusy(false)
    setLintBusy(false)
    setPullNotice(undefined)
    setFailure(undefined)
    lastSourceId.current = undefined
    if (repoId !== '' && activeBranch !== '') void runList('browse', repoId, activeBranch, includeArchivedRef.current, '')
  }, [repoId, activeBranch, runList])

  const changeRepo = (next: string): void => {
    if (next === repoId) return
    const repo = (snapshot?.repos ?? []).find(candidate => candidate.repoId === next)
    branchTouched.current = false
    setRepoId(next)
    setBranch(repo?.branch ?? '')
  }

  const changeBranch = (next: string): void => {
    if (next === '' || next === activeBranch) return
    branchTouched.current = true
    setBranch(next)
  }

  const submitSearch = (): void => {
    if (repoId === '' || activeBranch === '') return
    const trimmed = query.trim()
    if (trimmed === '') {
      setQuery('')
      setResults(undefined)
      setIndexNote(undefined)
      void runList('browse', repoId, activeBranch, includeArchived, '')
      return
    }
    void runList('search', repoId, activeBranch, includeArchived, trimmed)
  }

  const changeArchived = (next: boolean): void => {
    setIncludeArchived(next)
    includeArchivedRef.current = next
    if (repoId === '' || activeBranch === '') return
    if (results !== undefined && query.trim() !== '') void runList('search', repoId, activeBranch, next, query.trim())
    else {
      setResults(undefined)
      void runList('browse', repoId, activeBranch, next, '')
    }
  }

  const refreshCurrentList = (): void => {
    if (repoId === '' || activeBranch === '') return
    if (results !== undefined && query.trim() !== '') void runList('search', repoId, activeBranch, includeArchived, query.trim())
    else void runList('browse', repoId, activeBranch, includeArchived, '')
  }

  const openPage = async (targetRef: string, revision?: string, appendOffset?: number): Promise<void> => {
    if (repoId === '' || activeBranch === '') return
    const targetRepo = repoId
    const targetBranch = activeBranch
    const appending = appendOffset !== undefined
    const seq = ++readSeq.current
    readAbort.current?.abort()
    const controller = new AbortController()
    readAbort.current = controller

    if (appending) {
      setPageBusy('more')
    } else {
      historySeq.current += 1
      historyAbort.current?.abort()
      setHistory(undefined)
      setHistoryOffset(0)
      setHistoryBusy(false)
      setPageBusy('page')
      setSelectedPageId(targetRef)
      setPageRead(undefined)
      setSourceRead(undefined)
      lastSourceId.current = undefined
    }
    setFailure(current => current?.kind === 'page' ? undefined : current)
    try {
      const result = await api.read({
        repoId: targetRepo,
        branch: targetBranch,
        ref: targetRef,
        ...(revision === undefined ? {} : { revision }),
        ...(appendOffset === undefined ? {} : { offset: appendOffset }),
      }, controller.signal)
      if (controller.signal.aborted || seq !== readSeq.current) return
      if (result.kind === 'page') {
        if (appending) {
          setPageRead(previous => previous === undefined || previous.kind !== 'page' ? result : {
            ...previous,
            body: previous.body + result.body,
            offset: result.offset,
            truncated: result.truncated,
            nextOffset: result.nextOffset,
          })
        } else {
          setPageRead(result)
        }
      } else {
        setSourceRead(result)
      }
    } catch (cause: unknown) {
      if (controller.signal.aborted || seq !== readSeq.current) return
      setFailure({ kind: 'page', message: messageOf(cause) })
    } finally {
      if (seq === readSeq.current) setPageBusy(undefined)
    }
  }

  const openSource = async (sourceId: string): Promise<void> => {
    if (repoId === '' || activeBranch === '') return
    const targetRepo = repoId
    const targetBranch = activeBranch
    lastSourceId.current = sourceId
    const seq = ++readSeq.current
    readAbort.current?.abort()
    const controller = new AbortController()
    readAbort.current = controller
    setPageBusy('source')
    setFailure(current => current?.kind === 'source' ? undefined : current)
    try {
      const result = await api.read({ repoId: targetRepo, branch: targetBranch, ref: sourceId }, controller.signal)
      if (controller.signal.aborted || seq !== readSeq.current) return
      if (result.kind === 'source') {
        setSourceRead(result)
      } else {
        historySeq.current += 1
        historyAbort.current?.abort()
        setSelectedPageId(sourceId)
        setPageRead(result)
        setSourceRead(undefined)
        setHistory(undefined)
        setHistoryOffset(0)
      }
    } catch (cause: unknown) {
      if (controller.signal.aborted || seq !== readSeq.current) return
      setFailure({ kind: 'source', message: messageOf(cause) })
    } finally {
      if (seq === readSeq.current) setPageBusy(undefined)
    }
  }

  const loadHistory = async (append = false): Promise<void> => {
    if (repoId === '' || activeBranch === '' || selectedPageId === undefined) return
    if (append && history === undefined) return
    historyAbort.current?.abort()
    const controller = new AbortController()
    historyAbort.current = controller
    const seq = ++historySeq.current
    setHistoryBusy(true)
    setFailure(current => current?.kind === 'history' ? undefined : current)
    try {
      const offset = append ? historyOffset : 0
      const result = await api.history({ repoId, branch: activeBranch, pageId: selectedPageId, limit: 20, offset }, controller.signal)
      if (controller.signal.aborted || seq !== historySeq.current) return
      if (append && history !== undefined) {
        setHistory({ ...result, versions: [...history.versions, ...result.versions] })
      } else {
        setHistory(result)
      }
      setHistoryOffset(result.offset + result.versions.length)
    } catch (cause: unknown) {
      if (controller.signal.aborted || seq !== historySeq.current) return
      setFailure({ kind: 'history', message: messageOf(cause) })
    } finally {
      if (seq === historySeq.current) setHistoryBusy(false)
    }
  }

  const runLint = async (): Promise<void> => {
    if (repoId === '' || activeBranch === '') return
    lintAbort.current?.abort()
    const controller = new AbortController()
    lintAbort.current = controller
    const seq = ++lintSeq.current
    setLintBusy(true)
    setFailure(current => current?.kind === 'lint' ? undefined : current)
    try {
      const result = await api.lint({ repoId, branch: activeBranch }, controller.signal)
      if (controller.signal.aborted || seq !== lintSeq.current) return
      setLint(result)
    } catch (cause: unknown) {
      if (controller.signal.aborted || seq !== lintSeq.current) return
      setFailure({ kind: 'lint', message: messageOf(cause) })
    } finally {
      if (seq === lintSeq.current) setLintBusy(false)
    }
  }

  /** Fetch origin via pullRepo and reload every view that can show the old HEAD. */
  const pullCurrent = async (): Promise<void> => {
    if (pullBusyRef.current || repoId === '' || activeBranch === '') return
    const targetRepo = repoId
    const targetBranch = activeBranch
    const wasSearch = results !== undefined && query.trim() !== ''
    const searchText = query.trim()
    const archived = includeArchived
    const hadPage = pageRead !== undefined && selectedPageId !== undefined
    const selectedId = selectedPageId
    const hadLint = lint !== undefined
    pullAbort.current?.abort()
    const controller = new AbortController()
    pullAbort.current = controller
    pullBusyRef.current = true
    setPullBusy(true)
    setPullNotice(undefined)
    setFailure(current => current?.kind === 'pull' ? undefined : current)
    try {
      const next = await api.pullRepo(targetRepo, controller.signal, targetBranch)
      if (!mounted.current || controller.signal.aborted) return
      setSnapshot(next)
      setPullNotice(t('pullDone'))
      notifyChanged()
      await loadRepos()
      if (!mounted.current || controller.signal.aborted) return
      await runList(wasSearch ? 'search' : 'browse', targetRepo, targetBranch, archived, wasSearch ? searchText : '')
      if (!mounted.current || controller.signal.aborted) return
      if (hadPage && selectedId !== undefined) await openPage(selectedId)
      if (!mounted.current || controller.signal.aborted) return
      if (hadLint) await runLint()
    } catch (cause: unknown) {
      if (!mounted.current || controller.signal.aborted) return
      setFailure({ kind: 'pull', message: messageOf(cause) })
    } finally {
      pullBusyRef.current = false
      if (mounted.current) setPullBusy(false)
    }
  }

  const retryFailure = (): void => {
    if (failure === undefined) return
    switch (failure.kind) {
      case 'repos': void loadRepos(); break
      case 'list':
        if (results !== undefined && query.trim() !== '') void runList('search', repoId, activeBranch, includeArchived, query.trim())
        else void runList('browse', repoId, activeBranch, includeArchived, '')
        break
      case 'page':
        if (selectedPageId !== undefined) void openPage(selectedPageId)
        break
      case 'source':
        if (lastSourceId.current !== undefined) void openSource(lastSourceId.current)
        break
      case 'history': void loadHistory(false); break
      case 'lint': void runLint(); break
      case 'pull': void pullCurrent(); break
    }
  }

  const markdownLabels = useMemo<MarkdownLabels>(() => ({
    code: { copyLabel: t('copy'), copiedLabel: t('copied') },
    footnotes: t('footnotes'),
  }), [t])

  const pageStatusLabel = (status: string): string =>
    status === 'active' ? t('statusActive') : status === 'archived' ? t('statusArchived') : status
  const repoNames = snapshot?.repos ?? []
  const selectedRepo = repoNames.find(repo => repo.repoId === repoId)
  const repoStatusSuffix = (status: RepoView['status']): string =>
    status === 'ready' ? '' : ' · ' + t(REPO_STATUS_KEYS[status])
  const showRepoPicker = snapshot !== undefined && repoNames.length > 0
  const knownBranches = selectedRepo?.availableBranches ?? []
  const branchOptions = selectedRepo === undefined ? [] : [
    selectedRepo.branch,
    ...knownBranches.filter(name => name !== selectedRepo.branch),
    ...(activeBranch !== '' && activeBranch !== selectedRepo.branch && !knownBranches.includes(activeBranch) ? [activeBranch] : []),
  ]

  return (
    <div style={styles.page} className="vicissitude-plume-browser-page">
      <style>{BROWSER_CSS}</style>
      <div style={styles.scroll} className="vicissitude-plume-browser-scroll">
        <div style={styles.content}>
          <header style={styles.header}>
            <div style={styles.headingText}>
              <h1 style={styles.title}>{t('browserTitle')}</h1>
              <p style={styles.subtitle}>{t('browserSubtitle')}</p>
              {repoId === '' ? null : (
                <div role="group" aria-label={`${t('viewPages')} / ${t('viewGraph')}`} style={styles.viewTabs}>
                  <button type="button" aria-pressed={viewMode === 'page'} style={viewMode === 'page' ? { ...styles.viewTab, ...styles.viewTabActive } : styles.viewTab} onClick={() => setViewMode('page')}>{t('viewPages')}</button>
                  <button type="button" aria-pressed={viewMode === 'graph'} style={viewMode === 'graph' ? { ...styles.viewTab, ...styles.viewTabActive } : styles.viewTab} onClick={() => setViewMode('graph')}>{t('viewGraph')}</button>
                </div>
              )}
            </div>
            {showRepoPicker ? (
              <>
                <label style={styles.repoSelectLabel}>
                  <span style={styles.repoSelectCaption}>{t('browserRepo')}</span>
                  <select
                    aria-label={t('browserRepo')}
                    style={styles.select}
                    value={repoId}
                    disabled={pullBusy}
                    onChange={event => { changeRepo(event.target.value) }}
                  >
                    <option value="">{t('noRepo')}</option>
                    {repoNames.map(repo => (
                      <option key={repo.repoId} value={repo.repoId}>{repo.name}{repoStatusSuffix(repo.status)}</option>
                    ))}
                  </select>
                </label>
                {selectedRepo === undefined ? null : (
                  <label style={styles.repoSelectLabel}>
                    <span style={styles.repoSelectCaption}>{t('browserBranch')}</span>
                    <select
                      aria-label={t('browserBranch')}
                      style={styles.select}
                      value={activeBranch}
                      disabled={pullBusy}
                      onChange={event => { changeBranch(event.target.value) }}
                    >
                      {branchOptions.map(name => (
                        <option key={name} value={name}>{name}{name === selectedRepo.branch ? ' (' + t('defaultBranch') + ')' : ''}</option>
                      ))}
                    </select>
                  </label>
                )}
                {selectedRepo === undefined ? null : (
                  <button
                    type="button"
                    style={styles.button}
                    disabled={pullBusy || activeBranch === ''}
                    aria-busy={pullBusy ? true : undefined}
                    onClick={() => { void pullCurrent() }}
                  >{pullBusy ? t('pullingRepo') : t('pullRepo')}</button>
                )}
              </>
            ) : null}
          </header>

          {failure === undefined ? null : (
            <div role="alert" style={styles.errorBanner}>
              <span style={styles.errorText}>{failure.message}</span>
              <button type="button" style={styles.button} onClick={retryFailure}>{t('pickerRetry')}</button>
            </div>
          )}

          {snapshot === undefined ? (
            failure?.kind === 'repos' ? null : (
              <div role="status" aria-live="polite" style={styles.statusBlock}>{t('loading')}</div>
            )
          ) : repoNames.length === 0 ? (
            <div style={styles.emptyState}>
              <p style={styles.emptyTitle}>{t('browserNoRepos')}</p>
              <button type="button" style={styles.button} onClick={() => { void loadRepos() }}>{t('refresh')}</button>
            </div>
          ) : repoId === '' ? (
            <p style={styles.emptyState}>{t('browserNoRepo')}</p>
          ) : (
            <>
              {selectedRepo === undefined ? null : (
                <div style={styles.repoMeta}>
                  <span style={styles.chip}>{t('defaultBranch')}: {selectedRepo.branch}</span>
                  {selectedRepo.currentBranch === null ? null : (
                    <span style={styles.chip}>{t('currentBranch')}: {selectedRepo.currentBranch}</span>
                  )}
                  <span style={styles.chip}>{t('browserBranch')}: {activeBranch}</span>
                  {targetHead === undefined ? (
                    listBusy === undefined ? null : <span style={styles.chip}>{t('loading')}</span>
                  ) : (
                    <span style={{ ...styles.chip, ...styles.mono }} title={targetHead}>HEAD: {targetHead.slice(0, 12)}</span>
                  )}
                  {selectedRepo.status === 'ready' ? null : <span style={styles.chip}>{t(REPO_STATUS_KEYS[selectedRepo.status])}</span>}
                  {pullNotice === undefined ? null : <span role="status" aria-live="polite" style={styles.chip}>{pullNotice}</span>}
                  <span style={styles.chip}>{t('cacheInfo')}: {indexNote === undefined ? t('cacheUnchecked') : indexNote === 'rebuilt' ? t('cacheRebuilt') : t('cacheFresh')}</span>
                </div>
              )}
              {viewMode === 'graph' ? (
                <WikiGraphView
                  api={api} t={t} repoId={repoId} branch={activeBranch}
                  includeArchived={includeArchived} selectedPageId={selectedPageId}
                  onOpenPage={pageId => { setViewMode('page'); void openPage(pageId) }}
                  onChangeArchived={changeArchived}
                />
              ) : (
              <div className="vicissitude-plume-browser-layout" style={styles.layout}>
                <aside style={styles.listColumn} className="vicissitude-plume-browser-list" aria-label={t('pages')}>
                  <div style={styles.listCard} aria-busy={listBusy !== undefined ? true : undefined}>
                    <form role="search" style={styles.searchForm} onSubmit={event => { event.preventDefault(); submitSearch() }}>
                      <input
                        type="search"
                        aria-label={t('search')}
                        placeholder={t('searchPlaceholder')}
                        style={styles.input}
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                      />
                      <button type="submit" style={styles.button} disabled={listBusy === 'search'}>
                        {listBusy === 'search' ? t('searching') : t('search')}
                      </button>
                    </form>
                    <div style={styles.listToolbar}>
                      <label style={styles.check}>
                        <input type="checkbox" checked={includeArchived} onChange={event => changeArchived(event.target.checked)} />
                        <span>{t('includeArchived')}</span>
                      </label>
                      <button type="button" style={styles.buttonSmall} disabled={listBusy !== undefined} onClick={refreshCurrentList}>
                        {listBusy === 'browse' ? t('loadingPages') : t('browserRefresh')}
                      </button>
                    </div>
                    <h2 style={styles.listHeading}>
                      {results === undefined ? t('pages') : t('results')}
                      {listBusy === undefined ? ' (' + String(results === undefined ? pages.length : results.length) + ')' : ''}
                    </h2>
                    <p role="status" aria-live="polite" aria-atomic="true" style={styles.statusText}>
                      {listBusy === 'browse' ? t('loadingPages') : listBusy === 'search' ? t('searching') : ''}
                    </p>
                    {results === undefined ? (
                      pages.length === 0 ? (
                        listBusy === undefined && failure?.kind !== 'list' ? <p style={styles.muted}>{t('browserEmptyPages')}</p> : null
                      ) : (
                        <ul style={styles.list}>
                          {pages.map(page => {
                            const selected = selectedPageId === page.pageId
                            return (
                              <li key={page.pageId}>
                                <button
                                  type="button"
                                  aria-current={selected ? 'page' : undefined}
                                  style={{ ...styles.pageButton, ...(selected ? styles.pageButtonSelected : {}) }}
                                  onClick={() => { void openPage(page.pageId) }}
                                >
                                  <span style={styles.pageTitle}>{page.title}</span>
                                  <span style={styles.pageMeta}>{page.path} · {pageStatusLabel(page.status)}</span>
                                </button>
                              </li>
                            )
                          })}
                        </ul>
                      )
                    ) : results.length === 0 ? (
                      <p style={styles.muted}>{t('noResults')}</p>
                    ) : (
                      <ul style={styles.list}>
                        {results.map(item => {
                          const selected = selectedPageId === item.pageId
                          return (
                            <li key={item.pageId}>
                              <button
                                type="button"
                                aria-current={selected ? 'page' : undefined}
                                style={{ ...styles.pageButton, ...(selected ? styles.pageButtonSelected : {}) }}
                                onClick={() => { void openPage(item.pageId) }}
                              >
                                <span style={styles.pageTitle}>{item.title}</span>
                                <span style={styles.pageMeta}>{item.path} · {pageStatusLabel(item.status)}</span>
                                {item.snippet === '' ? null : <span className="vicissitude-plume-browser-snippet" style={styles.snippet}>{item.snippet}</span>}
                                <span style={styles.matchMeta}>{matchText(item)}</span>
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                </aside>

                <div style={styles.detailColumn} className="vicissitude-plume-browser-detail" aria-busy={pageBusy === 'page' || pageBusy === 'source' ? true : undefined}>
                  {pageBusy === 'source' ? (
                    <div role="status" aria-live="polite" style={styles.statusBlock}>{t('loadingSource')}</div>
                  ) : null}
                  {sourceRead === undefined ? null : (
                    <section style={styles.card} aria-label={t('sourceRecord')}>
                      <div style={styles.cardHeader}>
                        <h2 style={styles.cardTitle}>{t('sourceRecord')}: {sourceRead.sourceId}</h2>
                        <button type="button" style={styles.buttonSmall} onClick={() => setSourceRead(undefined)}>{t('close')}</button>
                      </div>
                      <div style={styles.chipRow}>
                        <span style={styles.chip}>{t('rawSnapshot')}: {sourceRead.rawAvailable ? t('rawAvailable') : t('rawMissing')}</span>
                        {sourceRead.rawPath === null
                          ? <span style={styles.muted}>{t('noRawSnapshot')}</span>
                          : <span style={styles.path}>{sourceRead.rawPath}</span>}
                      </div>
                      {sourceRead.content === undefined ? null : (
                        <div className="vicissitude-plume-browser-markdown" style={styles.detailColumn}>
                          <MarkdownText text={sourceRead.content} labels={markdownLabels} />
                        </div>
                      )}
                      <details style={styles.details}>
                        <summary style={styles.summary}>{t('sourceDetails')}</summary>
                        <pre style={styles.codeBlock}>{JSON.stringify(sourceRead.source, null, 2)}</pre>
                      </details>
                    </section>
                  )}

                  {pageBusy === 'page' && pageRead === undefined && sourceRead === undefined ? (
                    <div role="status" aria-live="polite" style={styles.statusBlock}>{t('loadingPage')}</div>
                  ) : null}

                  {pageRead === undefined ? (
                    pageBusy === 'page' || pageBusy === 'source' ? null : (
                      <div style={styles.emptyState}><p style={styles.emptyTitle}>{t('noPageSelected')}</p></div>
                    )
                  ) : (
                    <article style={styles.reader} aria-label={pageRead.title} aria-busy={pageBusy === 'more' ? true : undefined}>
                      <header style={styles.readerHeader}>
                        <div style={styles.readerTitleRow}>
                          <h2 style={styles.readerTitle}>{pageRead.title}</h2>
                          <span style={styles.chip}>{pageStatusLabel(pageRead.status)}</span>
                          {pageRead.pageKind === undefined || pageRead.pageKind === null ? null : <span style={styles.chip}>{pageRead.pageKind}</span>}
                          <span style={styles.chip}>{pageRead.isCurrent ? t('currentVersion') : t('oldRevision')}</span>
                        </div>
                        <div style={styles.readerSubRow}>
                          <span style={styles.path}>{pageRead.path}</span>
                          {pageRead.aliases.length > 0 ? <span style={styles.muted}>{pageRead.aliases.join(' · ')}</span> : null}
                        </div>
                      </header>
                      {pageRead.isCurrent ? null : (
                        <div style={styles.oldBanner}>
                          <span>{t('oldRevision')} · {pageRead.revision.slice(0, 12)}</span>
                          <button type="button" style={styles.buttonSmall} onClick={() => { void openPage(pageRead.pageId) }}>{t('backToCurrent')}</button>
                        </div>
                      )}
                      <div className="vicissitude-plume-browser-markdown" style={styles.detailColumn}>
                        <MarkdownText text={pageRead.body} labels={markdownLabels} />
                      </div>
                      {pageRead.truncated && pageRead.nextOffset !== null ? (
                        <div style={styles.moreRow}>
                          <button
                            type="button"
                            style={styles.button}
                            disabled={pageBusy === 'more'}
                            aria-busy={pageBusy === 'more' ? true : undefined}
                            onClick={() => { void openPage(pageRead.pageId, pageRead.isCurrent ? undefined : pageRead.revision, pageRead.nextOffset ?? undefined) }}
                          >{pageBusy === 'more' ? t('loadingMore') : t('readMore')}</button>
                          <span style={styles.muted}>{t('truncated')}</span>
                        </div>
                      ) : null}
                      <details style={styles.details}>
                        <summary style={styles.summary}>{t('pageMeta')}</summary>
                        <dl style={styles.metaList}>
                          <div style={styles.metaEntry}><dt style={styles.metaTerm}>{t('pagePath')}</dt><dd style={styles.metaValue}>{pageRead.path}</dd></div>
                          <div style={styles.metaEntry}><dt style={styles.metaTerm}>Page ID</dt><dd style={styles.metaValue}>{pageRead.pageId}</dd></div>
                          <div style={styles.metaEntry}><dt style={styles.metaTerm}>{t('revision')}</dt><dd style={styles.metaValue}>{pageRead.revision}</dd></div>
                          <div style={styles.metaEntry}><dt style={styles.metaTerm}>{t('currentVersion')}</dt><dd style={styles.metaValue}>{pageRead.currentRevision}</dd></div>
                        </dl>
                      </details>
                      <div style={styles.relations}>
                        <section style={styles.relationSection} aria-label={t('links')}>
                          <div style={styles.relationHeader}>
                            <h3 style={styles.relationTitle}>{t('links')}</h3>
                            <span style={styles.countBadge}>{String(pageRead.links.length)}</span>
                          </div>
                          {pageRead.links.length === 0 ? <p style={styles.muted}>{t('noLinks')}</p> : (
                            <ul style={styles.relationList}>
                              {pageRead.links.map(link => (
                                <li key={link.pageId + '-' + link.label}>
                                  <button
                                    type="button"
                                    style={{ ...styles.jumpItem, ...(link.exists ? {} : styles.jumpItemDisabled) }}
                                    disabled={!link.exists}
                                    onClick={() => { void openPage(link.pageId) }}
                                  >
                                    <span>{link.label}</span>
                                    <span style={styles.jumpSecondary}>{link.exists ? (link.title ?? link.pageId) : link.pageId + ' · ' + t('statusUnavailable')}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </section>
                        <section style={styles.relationSection} aria-label={t('backlinks')}>
                          <div style={styles.relationHeader}>
                            <h3 style={styles.relationTitle}>{t('backlinks')}</h3>
                            <span style={styles.countBadge}>{String(pageRead.backlinks.length)}</span>
                          </div>
                          {pageRead.backlinks.length === 0 ? <p style={styles.muted}>{t('noBacklinks')}</p> : (
                            <ul style={styles.relationList}>
                              {pageRead.backlinks.map(link => (
                                <li key={link.pageId + '-' + link.label}>
                                  <button type="button" style={styles.jumpItem} onClick={() => { void openPage(link.pageId) }}>
                                    <span>{link.title}</span>
                                    <span style={styles.jumpSecondary}>{link.label === '' ? link.path : link.label}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </section>
                        <section style={styles.relationSection} aria-label={t('sources')}>
                          <div style={styles.relationHeader}>
                            <h3 style={styles.relationTitle}>{t('sources')}</h3>
                            <span style={styles.countBadge}>{String(pageRead.sources.length)}</span>
                          </div>
                          {pageRead.sources.length === 0 ? <p style={styles.muted}>{t('noSources')}</p> : (
                            <ul style={styles.relationList}>
                              {pageRead.sources.map(source => (
                                <li key={source.sourceId}>
                                  <button
                                    type="button"
                                    style={{ ...styles.jumpItem, ...(source.available ? {} : styles.jumpItemDisabled) }}
                                    onClick={() => { void openSource(source.sourceId) }}
                                  >
                                    <span>{source.sourceId}</span>
                                    <span style={styles.jumpSecondary}>{source.available ? (source.rawPath ?? '') : t('sourceUnavailable')}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </section>
                      </div>
                      {pageRead.invalidLinks.length > 0 ? (
                        <div style={styles.errorBanner}>
                          <span style={styles.errorText}>{t('invalidLinks')}: {pageRead.invalidLinks.join(' , ')}</span>
                        </div>
                      ) : null}
                      <div style={styles.historyToolbar}>
                        <button
                          type="button"
                          style={styles.button}
                          disabled={historyBusy}
                          aria-busy={historyBusy ? true : undefined}
                          onClick={() => { void loadHistory(false) }}
                        >{historyBusy ? t('loadingHistory') : t('viewHistory')}</button>
                      </div>
                    </article>
                  )}

                  {history === undefined ? null : (
                    <section style={styles.card} aria-label={t('history')}>
                      <div style={styles.cardHeader}>
                        <h2 style={styles.cardTitle}>{t('history')}</h2>
                        <span style={styles.chip}>{String(history.total)}</span>
                      </div>
                      {history.versions.length === 0 ? <p style={styles.muted}>{t('noHistory')}</p> : (
                        <ol style={styles.historyList}>
                          {history.versions.map(version => (
                            <li key={version.changeSetId} style={styles.historyItem}>
                              <div style={styles.cardHeader}>
                                <strong style={styles.historySubject}>{version.subject}</strong>
                                {version.isCurrent ? <span style={styles.chip}>{t('currentVersion')}</span> : null}
                              </div>
                              <div style={styles.metaText}>
                                <span>{version.isoTime}</span>
                                <span>{version.authorName}</span>
                                {version.actorSession === null ? null : <span>{t('authorSession')}: {version.actorSession}</span>}
                              </div>
                              {version.note === null ? null : <div style={styles.metaText}>{version.note}</div>}
                              <div style={styles.metaText}>
                                <span>{t('changeSet')} {version.changeSetId.slice(0, 12)}</span>
                                <span>{t('revision')} {version.revision === null ? '—' : version.revision.slice(0, 12)}</span>
                              </div>
                              {version.revision === null ? null : (
                                <div style={styles.historyActions}>
                                  <button type="button" style={styles.buttonSmall} onClick={() => { void openPage(history.pageId, version.revision ?? undefined) }}>
                                    {version.isCurrent ? t('backToCurrent') : t('readOldVersion')}
                                  </button>
                                </div>
                              )}
                              <details style={styles.diff}>
                                <summary style={styles.summary}>{t('diff')}</summary>
                                <pre style={styles.codeBlock}>{version.diff}</pre>
                              </details>
                            </li>
                          ))}
                        </ol>
                      )}
                      {history.hasMore ? (
                        <div>
                          <button
                            type="button"
                            style={styles.button}
                            disabled={historyBusy}
                            aria-busy={historyBusy ? true : undefined}
                            onClick={() => { void loadHistory(true) }}
                          >{historyBusy ? t('loadingHistory') : t('loadMore')}</button>
                        </div>
                      ) : null}
                    </section>
                  )}

                  <details style={styles.secondaryCard}>
                    <summary style={styles.summaryStrong}>
                      {t('lint')}{lint === undefined ? '' : ' · ' + (lint.ok ? t('okLabel') : String(lint.issues.length) + ' ' + t('issues'))}
                    </summary>
                    <div style={styles.lintBody} aria-busy={lintBusy ? true : undefined}>
                      <div style={styles.toolbarRow}>
                        <button
                          type="button"
                          style={styles.button}
                          disabled={lintBusy}
                          aria-busy={lintBusy ? true : undefined}
                          onClick={() => { void runLint() }}
                        >{lintBusy ? t('working') : t('runLint')}</button>
                        {lint === undefined ? <span style={styles.muted}>{t('lintHint')}</span> : (
                          <>
                            <span style={styles.chip}>{t('pagesCount').replace('{count}', String(lint.pageCount))}</span>
                            {lint.index === null ? null : (
                              <span style={styles.chip}>{t('cacheInfo')}: {lint.index.exists ? (lint.index.fresh ? t('cacheFresh') : t('cacheMissing')) : t('cacheMissing')}</span>
                            )}
                          </>
                        )}
                      </div>
                      {lint === undefined ? null : (
                        <>
                          {lint.issues.length === 0 ? <p style={styles.muted}>{t('noIssues')}</p> : (
                            <div style={styles.lintList}>
                              {lint.issues.map((issue, index) => (
                                <div key={issue.code + '-' + String(index)} style={issue.severity === 'error' ? styles.issueError : styles.issueText}>
                                  [{issue.code}] {issue.pageId ?? issue.path ?? ''} {issue.message}
                                </div>
                              ))}
                            </div>
                          )}
                          {lint.advisory.length > 0 ? (
                            <>
                              <h4 style={styles.subheading}>{t('advisory')}</h4>
                              <div style={styles.lintList}>
                                {lint.advisory.map((item, index) => (
                                  <div key={item.code + '-' + String(index)} style={styles.issueText}>[{item.code}] {item.pageId ?? item.path ?? ''} {item.message}</div>
                                ))}
                              </div>
                            </>
                          ) : null}
                        </>
                      )}
                    </div>
                  </details>
                </div>
              </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
