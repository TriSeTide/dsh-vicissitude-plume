/**
 * Shared session wiki repository picker. Registered in conversation.hero.options
 * (new-session hero) and conversation.input.left (inside a conversation).
 * @module @trisetide/vicissitude-plume/client/RepoPicker
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PickerSnapshot, VicissitudePlumeApi } from './api.ts'
import { messageOf, REPO_STATUS_KEYS } from './api.ts'
import { notifyChanged, subscribeChanged } from './events.ts'

export interface RepoPickerInjected { readonly api: VicissitudePlumeApi }
export type RepoPickerProps = PropsRuntime<'conversation.hero.options'> & PropsLocale<'vicissitudePlume'> & InjectFace<RepoPickerInjected>

const selectStyle = {
  maxWidth: '220px', height: '28px', padding: '0 8px', fontSize: '12px',
  color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-module-platform)',
  border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)',
}

/** Render the compact Wiki repository select used by both conversation seats. */
export function RepoPicker({ api, t, sessionId }: RepoPickerProps): ReactNode {
  const [snapshot, setSnapshot] = useState<PickerSnapshot>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const mounted = useRef(true)

  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    if (busyRef.current) return
    try {
      const next = await api.getSessionRepo(sessionId, signal ?? new AbortController().signal)
      if (!mounted.current || signal?.aborted) return
      setSnapshot(next)
      setError(undefined)
    } catch (cause: unknown) {
      if (!mounted.current || signal?.aborted) return
      setError(messageOf(cause))
    }
  }, [api, sessionId])

  useEffect(() => {
    mounted.current = true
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

  const change = async (value: string): Promise<void> => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const next = await api.setSessionRepo(sessionId, value === '' ? null : value, new AbortController().signal)
      setSnapshot(next)
      setError(undefined)
      notifyChanged()
    } catch (cause: unknown) {
      setError(messageOf(cause))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const current = snapshot?.repoId ?? null
  const repos = snapshot?.repos ?? []
  const selectedMissing = current !== null && !repos.some(repo => repo.repoId === current)

  return (
    <label title={t('pickerLabel')} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>
      <span>{t('pickerLabel')}</span>
      <select
        aria-label={t('pickerLabel')}
        style={selectStyle}
        disabled={busy || snapshot === undefined}
        value={current ?? ''}
        onChange={(event) => { void change(event.target.value) }}
      >
        <option value="">{t('noRepo')}</option>
        {selectedMissing ? <option value={current}>{current} · {t('pickerUnavailable')}</option> : null}
        {repos.map(repo => (
          <option key={repo.repoId} value={repo.repoId}>
            {repo.name}{repo.status === 'ready' ? '' : ` · ${t(REPO_STATUS_KEYS[repo.status])}`}
          </option>
        ))}
      </select>
      {error === undefined ? null : (
        <button type="button" title={error} onClick={() => { void load() }} style={{ fontSize: '11px', padding: '2px 6px' }}>
          {t('pickerRetry')}
        </button>
      )}
    </label>
  )
}