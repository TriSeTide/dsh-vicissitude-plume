/**
 * Session Wiki repository picker. Registered in conversation.hero.options for
 * blank new-session heroes and conversation.session.header.utilities for
 * existing Sessions; it is never registered in conversation.input.left.
 * @module @trisetide/vicissitude-plume/client/RepoPicker
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { IconChevronDownOutlineRegular, Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PickerSnapshot, VicissitudePlumeApi } from './api.ts'
import { messageOf, REPO_STATUS_KEYS } from './api.ts'
import { notifyChanged, subscribeChanged } from './events.ts'
import { WikiIcon } from './WikiIcon.tsx'

export interface RepoPickerInjected { readonly api: VicissitudePlumeApi }
type RepoPickerLocale = PropsLocale<'vicissitudePlume'>
export type RepoPickerProps = PropsRuntime<'conversation.hero.options'> & RepoPickerLocale & InjectFace<RepoPickerInjected>
export type HeaderRepoPickerProps = PropsRuntime<'conversation.session.header.utilities'> & RepoPickerLocale & InjectFace<RepoPickerInjected>

const NO_REPO = '::no-repo'
const REPO_SEPARATOR = '::repo-separator'

const PICKER_CSS = [
  '.vicissitude-plume-repo-chip:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); }',
  '.vicissitude-plume-repo-chip[aria-expanded="true"] { background: var(--dsw-alias-interactive-bg-hover); }',
  '.vicissitude-plume-repo-toggle:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); }',
  '.vicissitude-plume-repo-toggle:disabled { cursor: default; opacity: 0.6; }',
].join('\n')

const styles: Record<string, CSSProperties> = {
  root: { display: 'inline-flex', alignItems: 'center', gap: '2px', minWidth: 0, maxWidth: '100%' },
  chip: { display: 'inline-flex', alignItems: 'center', gap: '4px', maxWidth: 'min(100%, 220px)', minHeight: '28px', padding: '0 8px', border: 'none', borderRadius: 'var(--dsw-radius-sm)', background: 'transparent', color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: '13px', lineHeight: '20px', fontWeight: 500, cursor: 'pointer' },
  chipDisabled: { cursor: 'default', opacity: 0.6 },
  label: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  icon: { display: 'inline-flex', flex: 'none', alignItems: 'center' },
  chevron: { display: 'inline-flex', flex: 'none', alignItems: 'center', color: 'var(--dsw-alias-label-caption)' },
  retry: { flex: 'none', padding: '2px 6px', fontSize: '11px', lineHeight: '17px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'transparent', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  menuLabel: { display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0 },
  menuName: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  menuStatus: { flex: 'none', fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)' },
  menuMissing: { color: 'var(--dsw-alias-label-tertiary)' },
  menuSeparator: { height: '0.5px', margin: '4px 0', background: 'var(--dsw-alias-border-l3)' },
  toggle: { display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '6px 10px', border: 'none', background: 'transparent', color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: '12px', lineHeight: '18px', textAlign: 'left', cursor: 'pointer' },
  toggleTrack: { display: 'inline-flex', alignItems: 'center', width: '26px', height: '16px', padding: '2px', boxSizing: 'border-box', flex: 'none', borderRadius: '999px', transition: 'background 0.15s ease' },
  toggleThumb: { width: '12px', height: '12px', borderRadius: '50%', background: 'var(--dsw-alias-bg-base)', transition: 'transform 0.15s ease' },
}

function RepoPickerView({ api, t, sessionId }: {
  readonly api: VicissitudePlumeApi
  readonly t: RepoPickerLocale['t']
  readonly sessionId: string
}): ReactNode {
  const [snapshot, setSnapshot] = useState<PickerSnapshot>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const busyRef = useRef(false)
  const mounted = useRef(true)
  const loadSeq = useRef(0)

  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    if (busyRef.current) return
    const seq = ++loadSeq.current
    try {
      const next = await api.getSessionRepo(sessionId, signal ?? new AbortController().signal)
      if (!mounted.current || signal?.aborted || seq !== loadSeq.current) return
      setSnapshot(next)
      setError(undefined)
    } catch (cause: unknown) {
      if (!mounted.current || signal?.aborted || seq !== loadSeq.current) return
      setError(messageOf(cause))
    }
  }, [api, sessionId])

  useEffect(() => {
    mounted.current = true
    setSnapshot(undefined)
    setError(undefined)
    setMenuOpen(false)
    const controller = new AbortController()
    void load(controller.signal)
    const unsubscribe = subscribeChanged(() => { void load() })
    const onFocus = (): void => { void load() }
    window.addEventListener('focus', onFocus)
    return () => {
      mounted.current = false
      controller.abort()
      unsubscribe()
      window.removeEventListener('focus', onFocus)
    }
  }, [load])

  const change = async (repoId: string | null): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const next = await api.setSessionRepo(sessionId, repoId, new AbortController().signal)
      if (!mounted.current) return
      setSnapshot(next)
      setError(undefined)
      notifyChanged()
    } catch (cause: unknown) {
      if (mounted.current) setError(messageOf(cause))
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const toggleInjection = async (patch: { injectMemoryPrompt?: boolean; injectOverview?: boolean }): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const next = await api.setSessionInjection(sessionId, patch, new AbortController().signal)
      if (!mounted.current) return
      setSnapshot(next)
      setError(undefined)
      notifyChanged()
    } catch (cause: unknown) {
      if (mounted.current) setError(messageOf(cause))
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const current = snapshot?.repoId ?? null
  const repos = snapshot?.repos ?? []
  const selectedMissing = current !== null && !repos.some(repo => repo.repoId === current)
  const selected = current === null ? undefined : repos.find(repo => repo.repoId === current)
  const label = selectedMissing ? t('pickerUnavailable') : selected?.name ?? t('noRepo')
  const chipDisabled = busy || snapshot === undefined

  const items: MenuEntry[] = [
    { id: NO_REPO, label: t('noRepo') },
  ]
  if (selectedMissing) {
    items.push({
      id: current ?? '::missing',
      label: <span style={{ ...styles.menuLabel, ...styles.menuMissing }}><span style={styles.menuName}>{current ?? ''}</span><span style={styles.menuStatus}>{t('pickerUnavailable')}</span></span>,
      icon: <WikiIcon />,
      disabled: true,
    })
  }
  if (repos.length > 0) {
    items.push({ type: 'separator', id: REPO_SEPARATOR })
    for (const repo of repos) {
      items.push({
        id: repo.repoId,
        label: (
          <span style={styles.menuLabel}>
            <span style={styles.menuName}>{repo.name}</span>
            {repo.status === 'ready' ? null : <span style={styles.menuStatus}>{t(REPO_STATUS_KEYS[repo.status])}</span>}
          </span>
        ),
        icon: <WikiIcon />,
      })
    }
  }

  const choose = (id: string): void => {
    setMenuOpen(false)
    const next = id === NO_REPO ? null : id
    if (next === current) return
    void change(next)
  }

  const toggleRow = (field: 'injectMemoryPrompt' | 'injectOverview', label: string): ReactNode => {
    const checked = snapshot?.[field] ?? true
    return (
      <button
        key={field}
        type="button"
        role="menuitemcheckbox"
        aria-checked={checked}
        className="vicissitude-plume-repo-toggle"
        style={styles.toggle}
        disabled={busy || snapshot === undefined}
        onClick={() => { void toggleInjection({ [field]: !checked }) }}
      >
        <span
          aria-hidden="true"
          style={{ ...styles.toggleTrack, background: checked ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-border-l3)' }}
        >
          <span style={{ ...styles.toggleThumb, transform: checked ? 'translateX(10px)' : 'translateX(0)' }} />
        </span>
        <span style={styles.menuName}>{label}</span>
      </button>
    )
  }

  const chip = (
    <button
      type="button"
      className="vicissitude-plume-repo-chip"
      style={{ ...styles.chip, ...(chipDisabled ? styles.chipDisabled : {}) }}
      aria-label={t('pickerLabel') + ': ' + label}
      title={t('pickerLabel')}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      disabled={chipDisabled}
      onClick={() => {
        if (chipDisabled) return
        if (menuOpen) {
          setMenuOpen(false)
          return
        }
        setError(undefined)
        setMenuOpen(true)
        void load()
      }}
    >
      <span style={styles.icon}><WikiIcon /></span>
      <span style={styles.label}>{label}</span>
      <span style={styles.chevron}><IconChevronDownOutlineRegular size={12} /></span>
    </button>
  )

  return (
    <div style={styles.root}>
      <style>{PICKER_CSS}</style>
      <Menu
        open={menuOpen}
        anchor={chip}
        items={items}
        selectedId={current ?? NO_REPO}
        onSelect={choose}
        onClose={() => { setMenuOpen(false) }}
        portal
        compact
        minWidthFromAnchor
      >
        {current === null ? null : (
          <>
            <div role="separator" style={styles.menuSeparator} />
            {toggleRow('injectMemoryPrompt', t('injectMemoryPrompt'))}
            {toggleRow('injectOverview', t('injectOverview'))}
          </>
        )}
      </Menu>
      {error === undefined ? null : (
        <button
          type="button"
          style={styles.retry}
          title={error}
          aria-label={t('pickerRetry') + ': ' + error}
          onClick={() => { setError(undefined); void load() }}
        >{t('pickerRetry')}</button>
      )}
    </div>
  )
}

/** New-session hero seat occupant. */
export function RepoPicker(props: RepoPickerProps): ReactNode {
  return <RepoPickerView api={props.api} t={props.t} sessionId={props.sessionId} />
}

/** Existing-session header utilities seat occupant. */
export function HeaderRepoPicker(props: HeaderRepoPickerProps): ReactNode {
  return <RepoPickerView api={props.api} t={props.t} sessionId={props.sessionId} />
}
