/**
 * Read-only Wiki browser section: search, Markdown reading, links/backlinks,
 * sources, version history with diffs, and lint. All data comes from Host RPC.
 * @module @trisetide/vicissitude-plume/client/WikiBrowserPage
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  HistoryResult, HostSnapshot, LintResult, PageRead, PageSummary, SearchItem,
  SourceRead, VicissitudePlumeApi,
} from './api.ts'
import { messageOf, REPO_STATUS_KEYS } from './api.ts'
import { subscribeChanged } from './events.ts'

export interface WikiBrowserInjected { readonly api: VicissitudePlumeApi }
export type WikiBrowserProps = PropsRuntime<'settings.section'> & PropsLocale<'vicissitudePlume'> & InjectFace<WikiBrowserInjected>

const styles: Record<string, CSSProperties> = {
  shell: { display: 'flex', flexDirection: 'column', gap: '14px', width: '100%', minHeight: 0, padding: '4px 0 48px', color: 'var(--dsw-alias-label-primary)' },
  header: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' },
  title: { margin: 0, fontSize: '20px', lineHeight: '28px' },
  muted: { margin: '2px 0 0', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
  row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  column: { display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 },
  layout: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '12px' },
  sidebar: { flex: '1 1 260px', maxWidth: '360px', minWidth: '240px' },
  main: { flex: '3 1 420px', minWidth: '280px' },
  card: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)' },
  input: { boxSizing: 'border-box', padding: '6px 8px', fontSize: '13px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)', minWidth: 0 },
  button: { padding: '4px 8px', fontSize: '12px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-module-platform)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  listButton: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px', width: '100%', textAlign: 'left', padding: '7px 9px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-module-platform)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  selected: { borderColor: 'var(--dsw-alias-state-business-primary)' },
  error: { border: '0.5px solid var(--dsw-alias-state-error-primary)', borderRadius: 'var(--dsw-radius-sm)', padding: '8px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' },
  code: { margin: 0, padding: '8px', fontSize: '11px', lineHeight: '17px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: 'var(--dsw-alias-bg-base)', borderRadius: 'var(--dsw-radius-sm)', maxHeight: '360px', overflow: 'auto' },
  body: { margin: 0, padding: '10px', fontSize: '13px', lineHeight: '20px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: 'var(--dsw-alias-bg-base)', borderRadius: 'var(--dsw-radius-sm)' },
  chip: { display: 'inline-flex', padding: '1px 8px', fontSize: '11px', lineHeight: '18px', borderRadius: '999px', background: 'var(--dsw-alias-bg-layer-3)' },
  sectionTitle: { margin: 0, fontSize: '13px', lineHeight: '20px' },
}

function btn(): CSSProperties { return styles.button! }
function inp(): CSSProperties { return styles.input! }

function matchText(item: SearchItem): string {
  return [item.kind ?? '', item.status, ...item.matches].filter(part => part !== '').join(' · ' )
}

/** Read-only browser over Host RPC. */
export function WikiBrowserPage({ api, t }: WikiBrowserProps): ReactNode {
  const [snapshot, setSnapshot] = useState<HostSnapshot>()
  const [repoId, setRepoId] = useState('')
  const [query, setQuery] = useState('')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [pages, setPages] = useState<readonly PageSummary[]>([])
  const [results, setResults] = useState<readonly SearchItem[]>()
  const [indexNote, setIndexNote] = useState<string>()
  const [selectedPageId, setSelectedPageId] = useState<string>()
  const [pageRead, setPageRead] = useState<PageRead>()
  const [sourceRead, setSourceRead] = useState<SourceRead>()
  const [history, setHistory] = useState<HistoryResult>()
  const [historyOffset, setHistoryOffset] = useState(0)
  const [lint, setLint] = useState<LintResult>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()
  const mounted = useRef(true)

  const loadRepos = useCallback(async (signal?: AbortSignal): Promise<void> => {
    try {
      const next = await api.state(signal ?? new AbortController().signal)
      if (!mounted.current || signal?.aborted) return
      setSnapshot(next)
      setRepoId(current => {
        if (current !== '' && next.repos.some(repo => repo.repoId === current)) return current
        return next.repos.find(repo => repo.ready)?.repoId ?? next.repos[0]?.repoId ?? ''
      })
      setError(undefined)
    } catch (cause: unknown) {
      if (!signal?.aborted) setError(messageOf(cause))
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
    }
  }, [loadRepos])

  const clearPage = (): void => {
    setSelectedPageId(undefined)
    setPageRead(undefined)
    setSourceRead(undefined)
    setHistory(undefined)
    setHistoryOffset(0)
  }

  const loadPages = async (targetRepo = repoId, archived = includeArchived): Promise<void> => {
    if (targetRepo === '') return
    setBusy('pages')
    setError(undefined)
    try {
      const response = await api.browse(targetRepo, archived, new AbortController().signal)
      setPages(response.pages)
      setResults(undefined)
    } catch (cause: unknown) {
      setError(messageOf(cause))
    } finally { setBusy(undefined) }
  }

  const search = async (): Promise<void> => {
    if (repoId === '') return
    if (query.trim() === '') { await loadPages(); return }
    setBusy('search')
    setError(undefined)
    try {
      const response = await api.search({ repoId, query: query.trim(), includeArchived }, new AbortController().signal)
      setResults(response.items)
      setIndexNote(response.index.status)
    } catch (cause: unknown) {
      setError(messageOf(cause))
    } finally { setBusy(undefined) }
  }

  const openPage = async (pageId: string, revision?: string, appendOffset?: number): Promise<void> => {
    if (repoId === '') return
    setBusy(appendOffset === undefined && revision === undefined ? 'page' : 'more')
    setError(undefined)
    try {
      const result = await api.read({
        repoId, ref: pageId,
        ...(revision === undefined ? {} : { revision }),
        ...(appendOffset === undefined ? {} : { offset: appendOffset }),
      }, new AbortController().signal)
      if (result.kind === 'page') {
        setSourceRead(undefined)
        if (appendOffset !== undefined) {
          setPageRead(previous => previous === undefined || previous.kind !== 'page' ? result : {
            ...previous,
            body: previous.body + result.body,
            offset: result.offset,
            truncated: result.truncated,
            nextOffset: result.nextOffset,
          })
        } else {
          setSelectedPageId(pageId)
          setPageRead(result)
          setHistory(undefined)
          setHistoryOffset(0)
        }
      } else {
        setSourceRead(result)
      }
    } catch (cause: unknown) {
      setError(messageOf(cause))
    } finally { setBusy(undefined) }
  }

  const loadHistory = async (append = false): Promise<void> => {
    if (repoId === '' || selectedPageId === undefined) return
    if (append && history === undefined) return
    setBusy('history')
    setError(undefined)
    try {
      const offset = append ? historyOffset : 0
      const result = await api.history({ repoId, pageId: selectedPageId, limit: 20, offset }, new AbortController().signal)
      if (append && history !== undefined) {
        setHistory({ ...result, versions: [...history.versions, ...result.versions] })
      } else {
        setHistory(result)
      }
      setHistoryOffset(result.offset + result.versions.length)
    } catch (cause: unknown) {
      setError(messageOf(cause))
    } finally { setBusy(undefined) }
  }
  const runLint = async (): Promise<void> => {
    if (repoId === '') return
    setBusy('lint')
    setError(undefined)
    try {
      setLint(await api.lint(repoId, new AbortController().signal))
    } catch (cause: unknown) {
      setError(messageOf(cause))
    } finally { setBusy(undefined) }
  }

  const pageStatusLabel = (status: string): string =>
    status === 'active' ? t('statusActive') : status === 'archived' ? t('statusArchived') : status
  const repoStatusSuffix = (status: keyof typeof REPO_STATUS_KEYS): string =>
    status === 'ready' ? '' : ` · ${t(REPO_STATUS_KEYS[status])}`
  const repoNames = snapshot?.repos ?? []
  const selectedRepo = repoNames.find(repo => repo.repoId === repoId)

  return (
    <div style={styles.shell}>
      <div style={styles.header}>
        <div><h2 style={styles.title}>{t('browserTitle')}</h2><p style={styles.muted}>{t('browserSubtitle')}</p></div>
        <div style={styles.row}>
          <label style={{ fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>{t('browserRepo')}</label>
          <select style={inp()} value={repoId} onChange={event => { setRepoId(event.target.value); clearPage(); setResults(undefined); setLint(undefined); setIndexNote(undefined); setPages([]) }}>
            <option value="">{t('noRepo')}</option>
            {repoNames.map(repo => <option key={repo.repoId} value={repo.repoId}>{repo.name}{repoStatusSuffix(repo.status)}</option>)}
          </select>
        </div>
      </div>
      {error === undefined ? null : <div style={styles.error}>{error}</div>}
      {repoId === '' ? <p style={styles.muted}>{t('browserNoRepo')}</p> : (
        <>
          <div style={styles.card}>
            <div style={styles.row}>
              <input style={{ ...inp(), flex: '1 1 240px' }} placeholder={t('searchPlaceholder')} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void search() }} />
              <button type="button" style={btn()} disabled={busy !== undefined} onClick={() => { void search() }}>{busy === 'search' ? t('searching') : t('search')}</button>
              <button type="button" style={btn()} disabled={busy !== undefined} onClick={() => { void loadPages() }}>{busy === 'pages' ? t('loadingPages') : t('browsePages')}</button>
              <label style={{ fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}><input type="checkbox" checked={includeArchived} onChange={event => setIncludeArchived(event.target.checked)} /> {t('includeArchived')}</label>
            </div>
            {selectedRepo === undefined ? null : (
              <div style={styles.row}>
                <span style={styles.chip}>{selectedRepo.name}</span>
                <span style={styles.chip}>{selectedRepo.currentBranch ?? selectedRepo.branch}</span>
                {selectedRepo.head === null ? null : <span style={styles.chip}>{selectedRepo.head.slice(0, 12)}</span>}
                {indexNote === undefined ? null : <span style={styles.chip}>{t('cacheInfo')}: {indexNote === 'rebuilt' ? t('cacheRebuilt') : t('cacheFresh')}</span>}
                <button type="button" style={btn()} disabled={busy !== undefined} onClick={() => { void runLint() }}>{busy === 'lint' ? t('working') : t('runLint')}</button>
              </div>
            )}
          </div>
          <div style={styles.layout}>
            <div style={{ ...styles.column, ...styles.sidebar }}>
              <div style={styles.card}>
                <h3 style={styles.sectionTitle}>{results === undefined ? `${t('pages')} (${String(pages.length)})` : `${t('results')} (${String(results.length)})`}</h3>
                {results === undefined
                  ? pages.map(page => (
                    <button key={page.pageId} type="button" style={{ ...styles.listButton, ...(selectedPageId === page.pageId ? styles.selected : {}) }} onClick={() => { void openPage(page.pageId) }}>
                      <strong style={{ fontSize: '12px' }}>{page.title}</strong>
                      <span style={styles.muted}>{page.path} · {pageStatusLabel(page.status)}</span>
                    </button>
                  ))
                  : results.length === 0
                    ? <p style={styles.muted}>{t('noResults')}</p>
                    : results.map(item => (
                      <button key={item.pageId} type="button" style={{ ...styles.listButton, ...(selectedPageId === item.pageId ? styles.selected : {}) }} onClick={() => { void openPage(item.pageId) }}>
                        <strong style={{ fontSize: '12px' }}>{item.title}</strong>
                        <span style={styles.muted}>{item.path} · {pageStatusLabel(item.status)}</span>
                        <span style={{ fontSize: '12px', lineHeight: '18px' }}>{item.snippet}</span>
                        <span style={styles.muted}>{matchText(item)}</span>
                      </button>
                    ))}
              </div>
            </div>
            <div style={{ ...styles.column, ...styles.main }}>
              {lint === undefined ? null : (
                <div style={styles.card}>
                  <div style={styles.row}>
                    <h3 style={styles.sectionTitle}>{t('lint')}</h3>
                    <span style={styles.chip}>{lint.ok ? t('okLabel') : `${String(lint.issues.length)} ${t('issues')}`}</span>
                    <span style={styles.chip}>{t('pagesCount').replace('{count}', String(lint.pageCount))}</span>
                    {lint.index === null ? null : <span style={styles.chip}>{t('cacheInfo')}: {lint.index.exists ? (lint.index.fresh ? t('cacheFresh') : t('cacheMissing')) : t('cacheMissing')}</span>}
                  </div>
                  {lint.issues.length === 0 ? <p style={styles.muted}>{t('noIssues')}</p> : lint.issues.map((issue, index) => (
                    <div key={`${issue.code}-${String(index)}`} style={issue.severity === 'error' ? styles.error : styles.muted}>
                      [{issue.code}] {issue.pageId ?? issue.path ?? ''} {issue.message}
                    </div>
                  ))}
                  {lint.advisory.length > 0 ? (
                    <>
                      <h4 style={styles.sectionTitle}>{t('advisory')}</h4>
                      {lint.advisory.map((item, index) => <div key={`${item.code}-${String(index)}`} style={styles.muted}>[{item.code}] {item.pageId ?? item.path ?? ''} {item.message}</div>)}
                    </>
                  ) : null}
                </div>
              )}
              {pageRead === undefined ? <p style={styles.muted}>{t('noPageSelected')}</p> : (
                <div style={styles.card}>
                  <div style={styles.row}>
                    <strong style={{ fontSize: '15px' }}>{pageRead.title}</strong>
                    <span style={styles.chip}>{pageStatusLabel(pageRead.status)}</span>
                    {pageRead.pageKind === undefined || pageRead.pageKind === null ? null : <span style={styles.chip}>{pageRead.pageKind}</span>}
                    <span style={styles.chip}>{pageRead.isCurrent ? t('currentVersion') : t('oldRevision')}</span>
                  </div>
                  <div style={styles.muted}>{pageRead.path} · {pageRead.pageId} · {t('revision')} {pageRead.revision.slice(0, 12)}</div>
                  {pageRead.aliases.length > 0 ? <div style={styles.muted}>{pageRead.aliases.join(' · ')}</div> : null}
                  <pre style={styles.body}>{pageRead.body}</pre>
                  {pageRead.truncated && pageRead.nextOffset !== null ? (
                    <div style={styles.row}><button type="button" style={btn()} disabled={busy !== undefined} onClick={() => { void openPage(pageRead.pageId, pageRead.isCurrent ? undefined : pageRead.revision, pageRead.nextOffset ?? undefined) }}>{t('readMore')}</button></div>
                  ) : null}
                  {pageRead.isCurrent ? null : <div style={styles.row}><button type="button" style={btn()} onClick={() => { void openPage(pageRead.pageId) }}>{t('backToCurrent')}</button></div>}
                  <div style={styles.row}>
                    <h4 style={styles.sectionTitle}>{t('links')}</h4>
                    {pageRead.links.length === 0 ? <span style={styles.muted}>{t('noLinks')}</span> : pageRead.links.map(link => (
                      <button key={`${link.pageId}-${link.label}`} type="button" style={btn()} disabled={!link.exists} onClick={() => { void openPage(link.pageId) }}>
                        {link.label} → {link.exists ? (link.title ?? link.pageId) : `${link.pageId} (${t('statusUnavailable')})`}
                      </button>
                    ))}
                  </div>
                  {pageRead.invalidLinks.length > 0 ? <div style={styles.error}>{t('invalidLinks')}: {pageRead.invalidLinks.join(' , ')}</div> : null}
                  <div style={styles.row}>
                    <h4 style={styles.sectionTitle}>{t('backlinks')}</h4>
                    {pageRead.backlinks.length === 0 ? <span style={styles.muted}>{t('noBacklinks')}</span> : pageRead.backlinks.map(link => (
                      <button key={`${link.pageId}-${link.label}`} type="button" style={btn()} onClick={() => { void openPage(link.pageId) }}>{link.title}</button>
                    ))}
                  </div>
                  <div style={styles.row}>
                    <h4 style={styles.sectionTitle}>{t('sources')}</h4>
                    {pageRead.sources.length === 0 ? <span style={styles.muted}>{t('noSources')}</span> : pageRead.sources.map(source => (
                      <button key={source.sourceId} type="button" style={btn()} onClick={() => { void openPage(source.sourceId) }}>{source.sourceId}{source.available ? '' : ` (${t('sourceUnavailable')})`}</button>
                    ))}
                  </div>
                  <div style={styles.row}>
                    <button type="button" style={btn()} disabled={busy !== undefined} onClick={() => { void loadHistory(false) }}>{busy === 'history' ? t('loadingHistory') : t('viewHistory')}</button>
                  </div>
                </div>
              )}
              {sourceRead === undefined ? null : (
                <div style={styles.card}>
                  <div style={styles.row}>
                    <strong>{t('sourceRecord')}: {sourceRead.sourceId}</strong>
                    <button type="button" style={btn()} onClick={() => setSourceRead(undefined)}>{t('close')}</button>
                  </div>
                  <div style={styles.muted}>{t('rawSnapshot')}: {sourceRead.rawPath ?? t('noRawSnapshot')} ({sourceRead.rawAvailable ? t('rawAvailable') : t('rawMissing')})</div>
                  {sourceRead.content === undefined ? null : <pre style={styles.body}>{sourceRead.content}</pre>}
                  <pre style={styles.code}>{JSON.stringify(sourceRead.source, null, 2)}</pre>
                </div>
              )}
              {history === undefined ? null : (
                <div style={styles.card}>
                  <div style={styles.row}><h3 style={styles.sectionTitle}>{t('history')}</h3><span style={styles.chip}>{history.total}</span></div>
                  {history.versions.length === 0 ? <p style={styles.muted}>{t('noHistory')}</p> : history.versions.map(version => (
                    <div key={version.changeSetId} style={{ ...styles.card, padding: '8px' }}>
                      <div style={styles.row}>
                        <strong style={{ fontSize: '12px' }}>{version.subject}</strong>
                        {version.isCurrent ? <span style={styles.chip}>{t('currentVersion')}</span> : null}
                        <span style={styles.chip}>{version.isoTime}</span>
                        {version.actorSession === null ? null : <span style={styles.chip}>{t('authorSession')}: {version.actorSession}</span>}
                      </div>
                      <div style={styles.muted}>{t('changeSet')} {version.changeSetId.slice(0, 12)} · {t('revision')} {version.revision?.slice(0, 12) ?? '—'} · {version.authorName}</div>
                      <div style={styles.row}>
                        {version.revision === null ? null : <button type="button" style={btn()} onClick={() => { void openPage(history.pageId, version.revision ?? undefined) }}>{version.isCurrent ? t('backToCurrent') : t('readOldVersion')}</button>}
                      </div>
                      <details>
                        <summary style={{ cursor: 'pointer', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>{t('diff')}</summary>
                        <pre style={styles.code}>{version.diff}</pre>
                      </details>
                    </div>
                  ))}
                  {history.hasMore ? <button type="button" style={btn()} disabled={busy !== undefined} onClick={() => { void loadHistory(true) }}>{busy === 'history' ? t('loadingHistory') : t('loadMore')}</button> : null}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}