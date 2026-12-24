/**
 * Vicissitude-Plume settings section: Wiki repositories, reusable Git
 * credentials (never showing secrets).
 * @module @trisetide/vicissitude-plume/client/SettingsPage
 */

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { CredentialDraft, CredentialView, HostSnapshot, RepoView, SyncState, VicissitudePlumeApi } from './api.ts'
import { messageOf, REPO_STATUS_KEYS } from './api.ts'
import { notifyChanged, subscribeChanged } from './events.ts'
import type { VicissitudePlumeLocaleKey } from './locales.ts'
import { DEFAULT_WIKI_MEMORY_PROMPT, MAX_WIKI_MEMORY_PROMPT_LENGTH } from '../prompt.ts'

export interface SettingsPageInjected { readonly api: VicissitudePlumeApi }
export type SettingsPageProps = PropsRuntime<'settings.section'> & PropsLocale<'vicissitudePlume'> & InjectFace<SettingsPageInjected>

const styles: Record<string, CSSProperties> = {
  shell: { display: 'flex', flexDirection: 'column', gap: '16px', width: '100%', minHeight: 0, padding: '4px 0 48px', color: 'var(--dsw-alias-label-primary)' },
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' },
  title: { margin: 0, fontSize: '20px', lineHeight: '28px' },
  muted: { margin: '2px 0 0', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' },
  row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' },
  panel: { display: 'flex', flexDirection: 'column', gap: '10px' },
  sectionTitle: { margin: 0, fontSize: '14px', lineHeight: '20px' },
  card: { display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)' },
  error: { border: '0.5px solid var(--dsw-alias-state-error-primary)', borderRadius: 'var(--dsw-radius-sm)', padding: '8px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)' },
  notice: { border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)', padding: '8px 10px', fontSize: '12px', color: 'var(--dsw-alias-state-success-primary)' },
  field: { display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', flex: '1 1 200px', minWidth: 0 },
  input: { boxSizing: 'border-box', width: '100%', padding: '6px 8px', fontSize: '13px', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  button: { padding: '5px 10px', fontSize: '12px', cursor: 'pointer', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-module-platform)', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-sm)' },
  chip: { display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '1px 8px', fontSize: '11px', lineHeight: '18px', borderRadius: '999px', background: 'var(--dsw-alias-bg-layer-3)' },
  code: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '11px', overflowWrap: 'anywhere', color: 'var(--dsw-alias-label-secondary)' },
  empty: { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' },
  link: { color: 'var(--dsw-alias-label-primary)', textDecoration: 'underline', cursor: 'pointer' },
  overlay: { position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', background: 'rgba(0, 0, 0, 0.45)' },
  dialog: { boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: '12px', width: 'min(600px, 100%)', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto', padding: '16px', border: '0.5px solid var(--dsw-alias-border-l3)', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)', color: 'var(--dsw-alias-label-primary)', outline: 'none' },
  dialogHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' },
  dialogTitle: { margin: 0, fontSize: '15px', lineHeight: '22px' },
  steps: { margin: 0, paddingLeft: '20px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px', lineHeight: '20px' },
  buttonBusy: { display: 'inline-flex', alignItems: 'center', gap: '6px' },
  status: { display: 'flex', alignItems: 'center', gap: '6px', margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' },
  branchSyncList: { display: 'flex', flexDirection: 'column', gap: '6px', paddingTop: '6px', borderTop: '0.5px solid var(--dsw-alias-border-l3)' },
  branchSyncTitle: { margin: 0, fontSize: '11px', lineHeight: '17px', color: 'var(--dsw-alias-label-tertiary)' },
  branchSyncRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', fontSize: '12px' },
}

const SPINNER_CSS = [
  '@keyframes vicissitude-plume-spin { to { transform: rotate(360deg); } }',
  '.vicissitude-plume-spinner { width: 12px; height: 12px; box-sizing: border-box; border: 1.5px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: vicissitude-plume-spin 0.8s linear infinite; }',
  '@media (prefers-reduced-motion: reduce) { .vicissitude-plume-spinner { animation: none; } }',
].join('\n')

function Spinner(): ReactNode {
  return <span className="vicissitude-plume-spinner" aria-hidden="true" />
}

interface RepoFormState {
  name: string; location: string; branch: string; credentialRef: string; autoPush: boolean;
}
const emptyRepoForm: RepoFormState = { name: '', location: '', branch: '', credentialRef: '', autoPush: true }
interface CredentialFormState { name: string; type: 'https' | 'ssh'; username: string; host: string }
const emptyCredentialForm: CredentialFormState = { name: '', type: 'https', username: '', host: '' }

function inputStyle(): CSSProperties { return styles.input! }
function buttonStyle(): CSSProperties { return styles.button! }

function field(label: string, control: ReactNode): ReactNode {
  return <label style={styles.field}><span>{label}</span>{control}</label>
}

function branchSyncLabel(t: SettingsPageProps['t'], state: SyncState['state']): string {
  if (state === 'synced') return t('statusSynced')
  if (state === 'pending') return t('statusSyncPending')
  if (state === 'failed') return t('statusSyncFailed')
  if (state === 'diverged') return t('statusDiverged')
  return t('statusIdle')
}

const GUIDE_STEP_KEYS: readonly VicissitudePlumeLocaleKey[] = [
  'credentialGuideStepLogin',
  'credentialGuideStepOpenSettings',
  'credentialGuideStepCreateToken',
  'credentialGuideStepCopyToken',
  'credentialGuideStepUseToken',
]

interface ModalDialogProps {
  readonly t: SettingsPageProps['t']
  readonly titleId: string
  readonly title: string
  readonly busy?: boolean
  readonly width?: CSSProperties['width']
  readonly onClose: () => void
  readonly children: ReactNode
}

/** Accessible modal shell shared by the credential guide and the repository/credential forms. */
function ModalDialog({ t, titleId, title, busy = false, width, onClose, children }: ModalDialogProps): ReactNode {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const busyRef = useRef(busy)
  busyRef.current = busy

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const initial = dialog.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled])')
    if (initial !== null) initial.focus()
    else dialog.focus()
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        if (busyRef.current) return
        event.preventDefault()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
      if (items.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = items[0]!
      const last = items[items.length - 1]!
      const active = document.activeElement
      const inside = active !== null && dialog.contains(active)
      if (event.shiftKey) {
        if (active === first || active === dialog || !inside) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !inside) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      if (previous !== null && previous.isConnected) previous.focus()
    }
  }, [])

  return (
    <div style={styles.overlay} onMouseDown={event => { if (event.target === event.currentTarget && !busyRef.current) closeRef.current() }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy ? true : undefined}
        tabIndex={-1}
        style={width === undefined ? styles.dialog : { ...styles.dialog, width }}
      >
        <div style={styles.dialogHeader}>
          <h2 id={titleId} style={styles.dialogTitle}>{title}</h2>
          <button type="button" style={buttonStyle()} disabled={busy} onClick={onClose}>{t('close')}</button>
        </div>
        {children}
      </div>
    </div>
  )
}

/** Accessible modal explaining how to obtain and store a Git access token. */
function CredentialGuideDialog(props: { readonly t: SettingsPageProps['t']; readonly onClose: () => void }): ReactNode {
  const { t, onClose } = props
  return (
    <ModalDialog t={t} titleId="vicissitude-plume-credential-guide-title" title={t('credentialGuideTitle')} onClose={onClose}>
      <p style={styles.muted}>{t('credentialGuideIntro')}</p>
      <ol style={styles.steps}>
        {GUIDE_STEP_KEYS.map(key => <li key={key}>{t(key)}</li>)}
      </ol>
      <p style={styles.muted}>{t('credentialGuideNote')}</p>
    </ModalDialog>
  )
}

function RepoRow(props: {
  repo: RepoView; t: SettingsPageProps['t']; busy: string | undefined;
  credentialName: (id: string | null) => string;
  onEdit: () => void; onPrompt: () => void; onDelete: () => void; onRetry: () => void; onRetryBranch: (branch: string) => void; onRepair: () => void; onTest: () => void; testResult?: { ok: boolean; message: string } | undefined;
}): ReactNode {
  const { repo, t, busy } = props
  const availableBranches = repo.availableBranches ?? []
  const branchSyncEntries = Object.entries(repo.branchSync ?? {})
    .filter(([branch]) => branch !== repo.branch)
    .sort(([left], [right]) => left.localeCompare(right))
  return (
    <div style={styles.card}>
      <div style={styles.row}>
        <strong>{repo.name}</strong>
        <span style={styles.chip}>{t(REPO_STATUS_KEYS[repo.status])}</span>
        <span style={styles.chip}>{repo.kind === 'remote' ? t('kindRemote') : t('kindLocal')}</span>
        <span style={styles.chip}>{t('autoPush')}: {repo.autoPush ? '✓' : '—'}</span>
      </div>
      <div style={styles.code}>{repo.locationDisplay}</div>
      <div style={styles.row}>
        <span style={styles.chip}>{t('defaultBranch')}: {repo.branch}</span>
        <span style={styles.chip}>{t('availableBranches')}: {availableBranches.length === 0 ? '—' : availableBranches.join(', ')}</span>
        {repo.currentBranch !== null ? <span style={styles.chip}>{t('currentBranch')}: {repo.currentBranch}</span> : null}
        <span style={styles.chip}>{t('initialized')}: {repo.initialized ? '✓' : '✗'}</span>
        <span style={styles.chip}>{t('commitsAhead')}: {repo.commitsAhead}</span>
        <span style={styles.chip}>{repo.dirty ? t('worktreeDirty') : t('worktreeClean')}</span>
        <span style={styles.chip}>{t('credential')}: {props.credentialName(repo.credentialRef)}</span>
      </div>
      {repo.lastError !== null ? <div style={styles.error}>{t('lastError')}: {repo.lastError}</div> : null}
      {repo.recovery !== null && repo.recovery !== undefined ? <div style={styles.error}>{t('recovery')}: {repo.recovery}</div> : null}
      {branchSyncEntries.length === 0 ? null : (
        <div style={styles.branchSyncList}>
          <p style={styles.branchSyncTitle}>{t('branchSyncTitle')}</p>
          {branchSyncEntries.map(([branch, sync]) => (
            <div key={branch} style={styles.branchSyncRow} data-branch={branch}>
              <span style={styles.chip}>{branch}</span>
              <span style={styles.chip}>{branchSyncLabel(t, sync.state)}</span>
              {sync.commitsAhead > 0 ? <span style={styles.chip}>{t('commitsAhead')}: {sync.commitsAhead}</span> : null}
              {sync.state === 'pending' || sync.state === 'diverged' ? (
                <button
                  type="button"
                  style={buttonStyle()}
                  disabled={busy !== undefined}
                  aria-label={t('retrySync') + ': ' + branch}
                  title={t('retrySync') + ': ' + branch}
                  aria-busy={busy === 'retry:' + branch ? true : undefined}
                  onClick={() => props.onRetryBranch(branch)}
                >{busy === 'retry:' + branch ? t('syncing') : t('retrySync')}</button>
              ) : null}
              {sync.lastError === null ? null : (
                <div style={styles.error}>{sync.lastError}{sync.lastErrorCode === null ? '' : ' (' + sync.lastErrorCode + ')'}</div>
              )}
            </div>
          ))}
        </div>
      )}
      <div style={styles.row}>
        <button type="button" style={buttonStyle()} disabled={busy !== undefined} onClick={props.onEdit}>{t('editRepo')}</button>
        <button type="button" style={buttonStyle()} disabled={busy !== undefined} aria-busy={busy === 'test-repo' ? true : undefined} onClick={props.onTest}>
          {busy === 'test-repo' ? <span style={styles.buttonBusy}><Spinner />{t('testing')}</span> : t('testConnection')}
        </button>
        {repo.recovery !== null && repo.recovery !== undefined ? <button type="button" style={buttonStyle()} disabled={busy !== undefined} onClick={props.onRepair}>{busy === 'repair' ? t('working') : t('repair')}</button> : null}
        {repo.commitsAhead > 0 || repo.status === 'sync-pending' || repo.status === 'needs-auth' || repo.status === 'diverged'
          ? <button type="button" style={buttonStyle()} disabled={busy !== undefined} onClick={props.onRetry}>{busy === 'retry' ? t('syncing') : t('retrySync')}</button>
          : null}
        <button type="button" style={buttonStyle()} disabled={busy !== undefined} onClick={props.onDelete}>{t('delete')}</button>
        <button type="button" style={buttonStyle()} disabled={busy !== undefined} onClick={props.onPrompt}>{t('memoryPrompt')}</button>
      </div>
      {props.testResult === undefined ? null : (
        <div style={props.testResult.ok ? styles.notice : styles.error}>
          {props.testResult.ok ? t('testOk') : t('testFail')}: {props.testResult.message}
        </div>
      )}
    </div>
  )
}

/** Settings section for repositories and Git credentials. */
export function SettingsPage({ api, t }: SettingsPageProps): ReactNode {
  const [snapshot, setSnapshot] = useState<HostSnapshot>()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [showRepoForm, setShowRepoForm] = useState(false)
  const [editingRepoId, setEditingRepoId] = useState<string | null>(null)
  const [repoForm, setRepoForm] = useState<RepoFormState>(emptyRepoForm)
  const [repoTest, setRepoTest] = useState<{ ok: boolean; message: string }>()
  const [repoTests, setRepoTests] = useState<Record<string, { ok: boolean; message: string }>>({})
  const [credentialForm, setCredentialForm] = useState<CredentialFormState>(emptyCredentialForm)
  const [editingCredentialId, setEditingCredentialId] = useState<string | null>(null)
  const [showCredentialForm, setShowCredentialForm] = useState(false)
  const [showCredentialGuide, setShowCredentialGuide] = useState(false)
  const [secretEditorId, setSecretEditorId] = useState<string | null>(null)
  const [secretValue, setSecretValue] = useState('')
  const [loginBusyId, setLoginBusyId] = useState<string | null>(null)
  const [promptRepoId, setPromptRepoId] = useState<string | null>(null)
  const [promptEnabled, setPromptEnabled] = useState(true)
  const [promptText, setPromptText] = useState('')
  const mounted = useRef(true)
  const loginBusyRef = useRef(false)

  const apply = useCallback((next: HostSnapshot): void => {
    setSnapshot(next)
  }, [])

  const load = useCallback(async (signal?: AbortSignal): Promise<void> => {
    try {
      const next = await api.state(signal ?? new AbortController().signal)
      if (!mounted.current || signal?.aborted) return
      apply(next)
      setError(undefined)
    } catch (cause: unknown) {
      if (!mounted.current || signal?.aborted) return
      setError(messageOf(cause))
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [api, apply])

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

  const run = async (label: string, task: () => Promise<HostSnapshot>, done: VicissitudePlumeLocaleKey): Promise<HostSnapshot | undefined> => {
    if (busy !== undefined) return undefined
    setBusy(label)
    setError(undefined)
    setNotice(undefined)
    try {
      const next = await task()
      apply(next)
      setNotice(t(done))
      notifyChanged()
      return next
    } catch (cause: unknown) {
      setError(messageOf(cause))
      return undefined
    } finally {
      setBusy(undefined)
    }
  }

  const requestSystemLogin = async (credential: CredentialView): Promise<void> => {
    if (loginBusyRef.current || busy !== undefined) return
    loginBusyRef.current = true
    setLoginBusyId(credential.credentialId)
    setError(undefined)
    setNotice(undefined)
    try {
      const result = await api.loginCredential(credential.credentialId, new AbortController().signal)
      if (!mounted.current) return
      apply(result.snapshot)
      if (result.ok) {
        setNotice(t('loginSucceeded'))
        notifyChanged()
      } else {
        setError(result.message === '' ? t('loginFailed') : result.message)
        setShowCredentialGuide(true)
      }
    } catch (cause: unknown) {
      if (!mounted.current) return
      setError(messageOf(cause))
      setShowCredentialGuide(true)
    } finally {
      loginBusyRef.current = false
      if (mounted.current) setLoginBusyId(null)
    }
  }

  const resetRepoForm = (): void => {
    setShowRepoForm(false)
    setEditingRepoId(null)
    setRepoForm(emptyRepoForm)
    setRepoTest(undefined)
  }
  const closeRepoForm = (): void => {
    setError(undefined)
    resetRepoForm()
  }
  const openAddRepo = (): void => {
    setRepoForm(emptyRepoForm)
    setEditingRepoId(null)
    setRepoTest(undefined)
    setError(undefined)
    setShowRepoForm(true)
  }
  const openEditRepo = (repo: RepoView): void => {
    setRepoForm({ name: repo.name, location: repo.locationDisplay, branch: repo.branch, credentialRef: repo.credentialRef ?? '', autoPush: repo.autoPush })
    setEditingRepoId(repo.repoId)
    setRepoTest(undefined)
    setError(undefined)
    setShowRepoForm(true)
  }
  const submitRepo = async (): Promise<void> => {
    if (busy !== undefined) return
    const common = {
      name: repoForm.name.trim(),
      ...(repoForm.branch.trim() === '' ? {} : { branch: repoForm.branch.trim() }),
      credentialRef: repoForm.credentialRef === '' ? null : repoForm.credentialRef,
      autoPush: repoForm.autoPush,
    }
    const ok = editingRepoId === null
      ? await run('repo', () => api.addRepo({ ...common, location: repoForm.location.trim() }, new AbortController().signal), 'addRepoDone')
      : await run('repo', () => api.updateRepo(editingRepoId, { name: common.name, ...(common.branch === undefined ? {} : { branch: common.branch }), credentialRef: common.credentialRef, autoPush: common.autoPush }, new AbortController().signal), 'repoUpdated')
    if (ok !== undefined) resetRepoForm()
  }

  const openPromptEditor = (repo: RepoView): void => {
    setPromptRepoId(repo.repoId)
    setPromptEnabled(repo.prompt.enabled)
    setPromptText(repo.prompt.text)
    setError(undefined)
  }
  const closePromptEditor = (): void => {
    setPromptRepoId(null)
    setError(undefined)
  }
  const submitPrompt = async (): Promise<void> => {
    if (busy !== undefined || promptRepoId === null) return
    const repoId = promptRepoId
    const next = await run('prompt', () => api.setRepoPrompt(repoId, { enabled: promptEnabled, text: promptText }, new AbortController().signal), 'memoryPromptSaved')
    if (next !== undefined) setPromptRepoId(null)
  }

  const resetCredentialForm = (): void => {
    setShowCredentialForm(false)
    setEditingCredentialId(null)
    setCredentialForm(emptyCredentialForm)
  }
  const closeCredentialForm = (): void => {
    setError(undefined)
    resetCredentialForm()
  }
  const openAddCredential = (): void => {
    setCredentialForm(emptyCredentialForm)
    setEditingCredentialId(null)
    setError(undefined)
    setShowCredentialForm(true)
  }
  const openEditCredential = (cred: CredentialView): void => {
    setCredentialForm({ name: cred.name, type: cred.type, username: cred.username ?? '', host: cred.host ?? '' })
    setEditingCredentialId(cred.credentialId)
    setError(undefined)
    setShowCredentialForm(true)
  }
  const submitCredential = async (): Promise<void> => {
    if (busy !== undefined || loginBusyId !== null) return
    if (credentialForm.type === 'https' && credentialForm.username.trim() === '') {
      setError(t('credentialUsernameRequired'))
      return
    }
    const adding = editingCredentialId === null
    const previousIds = new Set((snapshot?.credentials ?? []).map(entry => entry.credentialId))
    const host = credentialForm.type === 'https' && credentialForm.host.trim() !== '' ? credentialForm.host.trim() : null
    const draft: CredentialDraft = {
      name: credentialForm.name.trim(), type: credentialForm.type,
      username: credentialForm.username.trim() === '' ? null : credentialForm.username.trim(),
      host,
    }
    const next = adding
      ? await run('credential', () => api.addCredential(draft, new AbortController().signal), 'credentialAdded')
      : await run('credential', () => api.updateCredential(editingCredentialId, draft, new AbortController().signal), 'credentialUpdated')
    if (next === undefined) return
    resetCredentialForm()
    if (!adding) return
    const created = next.credentials.find(entry => !previousIds.has(entry.credentialId))
    if (draft.type === 'https') {
      if (host !== null && created !== undefined) void requestSystemLogin(created)
      else setShowCredentialGuide(true)
    }
  }

  const credentialName = (id: string | null): string => {
    if (id === null) return t('noCredential')
    return snapshot?.credentials.find(entry => entry.credentialId === id)?.name ?? t('pickerUnavailable')
  }

  if (loading && snapshot === undefined) return <div style={styles.muted}>{t('loading')}</div>
  const credentialBusy = busy !== undefined || loginBusyId !== null
  const promptRepo = promptRepoId === null ? undefined : snapshot?.repos.find(repo => repo.repoId === promptRepoId)
  const promptOpen = promptRepoId !== null && promptRepo !== undefined
  const promptTooLong = promptText.length > MAX_WIKI_MEMORY_PROMPT_LENGTH
  const promptRequired = promptEnabled && promptText.trim() === ''
  const promptInvalid = promptTooLong || promptRequired
  const promptValidationMessage = promptRequired
    ? t('memoryPromptRequired')
    : promptTooLong ? t('memoryPromptTooLong').replace('{max}', String(MAX_WIKI_MEMORY_PROMPT_LENGTH)) : undefined

  return (
    <div style={styles.shell}>
      <style>{SPINNER_CSS}</style>
      <div style={styles.header}>
        <div><h2 style={styles.title}>{t('title')}</h2><p style={styles.muted}>{t('subtitle')}</p></div>
        <button type="button" style={buttonStyle()} disabled={busy !== undefined} onClick={() => { void load() }}>{t('refresh')}</button>
      </div>
      {error === undefined || showRepoForm || showCredentialForm || promptOpen ? null : <div role="alert" style={styles.error}>{t('actionFailed')}: {error}</div>}
      {loginBusyId === null ? null : (
        <div role="status" aria-live="polite" aria-busy="true" style={styles.notice}>
          <span style={styles.buttonBusy}><Spinner />{t('loginPending')}</span>
        </div>
      )}
      {notice === undefined ? null : <div style={styles.notice}>{notice}</div>}
      <section style={styles.panel}>
        <div style={styles.row}>
          <h3 style={styles.sectionTitle}>{t('reposTitle')}</h3>
          <button type="button" style={buttonStyle()} disabled={busy !== undefined} onClick={openAddRepo}>{t('addRepo')}</button>
        </div>
        {(snapshot?.repos.length ?? 0) === 0 ? <p style={styles.empty}>{t('reposEmpty')}</p> : null}
        {snapshot?.repos.map(repo => (
          <RepoRow
            key={repo.repoId} repo={repo} t={t} busy={busy}
            credentialName={credentialName}
            testResult={repoTests[repo.repoId]}
            onEdit={() => openEditRepo(repo)}
            onPrompt={() => openPromptEditor(repo)}
            onDelete={() => { if (window.confirm(t('deleteRepoConfirm'))) void run('delete', () => api.deleteRepo(repo.repoId, new AbortController().signal), 'repoDeleted') }}
            onRetry={() => { void run('retry', () => api.retrySync(repo.repoId, new AbortController().signal), 'actionDone') }}
            onRetryBranch={(branch) => { void run('retry:' + branch, () => api.retrySync(repo.repoId, new AbortController().signal, branch), 'actionDone') }}
            onRepair={() => { void run('repair', () => api.repairRepo(repo.repoId, new AbortController().signal), 'actionDone') }}
            onTest={async () => {
              setBusy('test-repo')
              try {
                const result = await api.testRepo(repo.repoId, new AbortController().signal)
                setRepoTests(previous => ({ ...previous, [repo.repoId]: result }))
              } catch (cause: unknown) {
                setRepoTests(previous => ({ ...previous, [repo.repoId]: { ok: false, message: messageOf(cause) } }))
              } finally { setBusy(undefined) }
            }}
          />
        ))}
      </section>
      <section style={styles.panel}>
        <div style={styles.row}>
          <h3 style={styles.sectionTitle}>{t('credentialsTitle')}</h3>
          <button type="button" style={buttonStyle()} disabled={credentialBusy} onClick={openAddCredential}>{t('addCredential')}</button>
        </div>
        <p style={styles.muted}>{t('secretHelp')}</p>
        <p style={styles.muted}>
          {t('credentialGuideHintLead')}
          <a
            href="#vicissitude-plume-credential-guide"
            style={styles.link}
            aria-haspopup="dialog"
            onClick={event => { event.preventDefault(); setShowCredentialGuide(true) }}
          >{t('credentialGuideLink')}</a>
          {t('credentialGuideHintTail')}
        </p>
        {(snapshot?.credentials.length ?? 0) === 0 ? <p style={styles.empty}>{t('credentialsEmpty')}</p> : null}
        {snapshot?.credentials.map((cred: CredentialView) => (
          <div key={cred.credentialId} style={styles.card}>
            <div style={styles.row}>
              <strong>{cred.name}</strong><span style={styles.chip}>{cred.type === 'ssh' ? 'SSH' : 'HTTPS'}</span>
              {cred.username !== null ? <span style={styles.chip}>{cred.username}</span> : null}
              {cred.host !== null ? <span style={styles.chip} title={t('credentialHost')}>{cred.host}</span> : null}
              <span style={styles.chip}>{cred.secretSet ? t('secretSet') : t('secretUnset')}</span>
            </div>
            <div style={styles.row}>
              <button type="button" style={buttonStyle()} disabled={credentialBusy} onClick={() => { openEditCredential(cred) }}>{t('editRepo')}</button>
              {cred.type === 'https' && cred.host !== null && cred.host !== '' ? (
                <button
                  type="button"
                  style={buttonStyle()}
                  disabled={credentialBusy}
                  aria-busy={loginBusyId === cred.credentialId ? true : undefined}
                  onClick={() => { void requestSystemLogin(cred) }}
                >{loginBusyId === cred.credentialId ? t('loginPending') : t('systemLogin')}</button>
              ) : null}
              {cred.type === 'https' ? (
                <button type="button" style={buttonStyle()} disabled={credentialBusy} onClick={() => { setSecretEditorId(cred.credentialId); setSecretValue('') }}>{t('setSecret')}</button>
              ) : null}
              {cred.secretSet ? <button type="button" style={buttonStyle()} disabled={credentialBusy} onClick={() => { void run('secret', () => api.clearCredentialSecret(cred.credentialId, new AbortController().signal), 'credentialUpdated') }}>{t('clearSecret')}</button> : null}
              <button type="button" style={buttonStyle()} disabled={credentialBusy} onClick={() => { if (window.confirm(t('deleteCredentialConfirm'))) void run('delete-cred', () => api.deleteCredential(cred.credentialId, new AbortController().signal), 'credentialDeleted') }}>{t('delete')}</button>
            </div>
            {secretEditorId === cred.credentialId ? (
              <div style={styles.row}>
                <input style={{ ...inputStyle(), flex: '1 1 240px' }} type="password" autoComplete="off" placeholder={t('secretPlaceholder')} value={secretValue} onChange={event => setSecretValue(event.target.value)} />
                <button type="button" style={buttonStyle()} disabled={credentialBusy || secretValue === ''} onClick={() => { void run('secret', () => api.setCredentialSecret(cred.credentialId, secretValue, new AbortController().signal), 'credentialUpdated').then((saved) => { if (saved !== undefined) { setSecretValue(''); setSecretEditorId(null) } }) }}>{t('save')}</button>
                <button type="button" style={buttonStyle()} onClick={() => { setSecretEditorId(null); setSecretValue('') }}>{t('cancel')}</button>
              </div>
            ) : null}
          </div>
        ))}
      </section>
      {showRepoForm ? (
        <ModalDialog
          t={t}
          titleId="vicissitude-plume-repo-form-title"
          title={editingRepoId === null ? t('addRepoTitle') : t('editRepoTitle')}
          busy={busy !== undefined}
          width="min(720px, 100%)"
          onClose={closeRepoForm}
        >
          {error === undefined ? null : <div role="alert" style={styles.error}>{t('actionFailed')}: {error}</div>}
            <div style={styles.row}>
              {field(t('name'), <input style={inputStyle()} value={repoForm.name} onChange={event => setRepoForm({ ...repoForm, name: event.target.value })} />)}
              {editingRepoId === null
                ? field(t('location'), <input style={inputStyle()} placeholder={t('locationHint')} value={repoForm.location} onChange={event => setRepoForm({ ...repoForm, location: event.target.value })} />)
                : <div style={{ ...styles.field }}><span>{t('location')}</span><span style={styles.code}>{repoForm.location}</span></div>}
          {field(t('defaultBranch'), <input style={inputStyle()} placeholder={t('branchHint')} value={repoForm.branch} onChange={event => setRepoForm({ ...repoForm, branch: event.target.value })} />)}
              {field(t('credential'), (
                <select style={inputStyle()} value={repoForm.credentialRef} onChange={event => setRepoForm({ ...repoForm, credentialRef: event.target.value })}>
                  <option value="">{t('noCredential')}</option>
                  {snapshot?.credentials.map(cred => <option key={cred.credentialId} value={cred.credentialId}>{cred.name} ({cred.type})</option>)}
                </select>
              ))}
            </div>
            <label style={{ ...styles.row, fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>
              <input type="checkbox" checked={repoForm.autoPush} onChange={event => setRepoForm({ ...repoForm, autoPush: event.target.checked })} />{t('autoPush')}
            </label>
            <div style={styles.row}>
              <button
                type="button"
                style={buttonStyle()}
                disabled={busy !== undefined || repoForm.name.trim() === ''}
                aria-busy={busy === 'repo' ? true : undefined}
                onClick={() => { void submitRepo() }}
              >{busy === 'repo'
                ? <span style={styles.buttonBusy}><Spinner />{t(editingRepoId === null ? 'savingNewRepo' : 'savingRepo')}</span>
                : t('save')}</button>
              <button type="button" style={buttonStyle()} disabled={busy !== undefined} onClick={closeRepoForm}>{t('cancel')}</button>
              {editingRepoId === null ? (
                <button type="button" style={buttonStyle()} disabled={busy !== undefined || repoForm.location.trim() === ''} aria-busy={busy === 'test' ? true : undefined} onClick={async () => {
                  setBusy('test')
                  try {
                    setRepoTest(await api.testConnection(repoForm.location.trim(), repoForm.credentialRef === '' ? null : repoForm.credentialRef, new AbortController().signal))
                  } catch (cause: unknown) { setRepoTest({ ok: false, message: messageOf(cause) }) } finally { setBusy(undefined) }
                }}>{busy === 'test' ? <span style={styles.buttonBusy}><Spinner />{t('testing')}</span> : t('testConnection')}</button>
              ) : null}
            </div>
            <div role="status" aria-live="polite" aria-atomic="true" style={styles.status}>
              {busy === 'repo' ? (
                <span style={styles.buttonBusy}>
                  <Spinner />
                  <span>{t(editingRepoId === null ? 'repoSavingHint' : 'repoSavingEditHint')}</span>
                </span>
              ) : null}
            </div>
            {repoTest === undefined ? null : <div style={repoTest.ok ? styles.notice : styles.error}>{repoTest.ok ? t('testOk') : t('testFail')}: {repoTest.message}</div>}
        </ModalDialog>
      ) : null}
      {showCredentialForm ? (
        <ModalDialog
          t={t}
          titleId="vicissitude-plume-credential-form-title"
          title={editingCredentialId === null ? t('addCredential') : t('editCredential')}
          busy={credentialBusy}
          width="min(720px, 100%)"
          onClose={closeCredentialForm}
        >
          {error === undefined ? null : <div role="alert" style={styles.error}>{t('actionFailed')}: {error}</div>}
            <div style={styles.row}>
              {field(t('credentialName'), <input style={inputStyle()} value={credentialForm.name} onChange={event => setCredentialForm({ ...credentialForm, name: event.target.value })} />)}
              {field(t('credentialType'), (
                <select style={inputStyle()} value={credentialForm.type} onChange={event => setCredentialForm({ ...credentialForm, type: event.target.value === 'ssh' ? 'ssh' : 'https' })}>
                  <option value="https">{t('credentialHttps')}</option>
                  <option value="ssh">{t('credentialSsh')}</option>
                </select>
              ))}
              {field(t('credentialUsername'), (
                <input
                  style={inputStyle()}
                  required={credentialForm.type === 'https'}
                  aria-required={credentialForm.type === 'https' ? true : undefined}
                  aria-describedby="vicissitude-plume-credential-username-hint"
                  value={credentialForm.username}
                  onChange={event => setCredentialForm({ ...credentialForm, username: event.target.value })}
                />
              ))}
            </div>
            <p id="vicissitude-plume-credential-username-hint" style={styles.muted}>{t('credentialUsernameHint')}</p>
            {credentialForm.type === 'https' ? (
              <div style={{ ...styles.field, flex: '1 1 100%' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span>{t('credentialHost')}</span>
                  <input
                    style={inputStyle()}
                    placeholder={t('credentialHostPlaceholder')}
                    value={credentialForm.host}
                    onChange={event => setCredentialForm({ ...credentialForm, host: event.target.value })}
                  />
                </label>
                <span style={{ fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)' }}>{t('credentialHostHint')}</span>
              </div>
            ) : null}
            <div style={styles.row}>
              <button type="button" style={buttonStyle()} disabled={credentialBusy || credentialForm.name.trim() === '' || (credentialForm.type === 'https' && credentialForm.username.trim() === '')} onClick={() => { void submitCredential() }}>{t('save')}</button>
              <button type="button" style={buttonStyle()} disabled={credentialBusy} onClick={closeCredentialForm}>{t('cancel')}</button>
            </div>
        </ModalDialog>
      ) : null}
      {promptOpen ? (
        <ModalDialog
          t={t}
          titleId="vicissitude-plume-prompt-title"
          title={t('memoryPrompt')}
          busy={busy !== undefined}
          width="min(720px, 100%)"
          onClose={closePromptEditor}
        >
          {error === undefined ? null : <div role="alert" style={styles.error}>{t('actionFailed')}: {error}</div>}
          <p style={styles.muted}>{t('memoryPromptScope').replace('{name}', promptRepo.name)}</p>
          <label style={{ ...styles.row, fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }}>
            <input
              type="checkbox"
              checked={promptEnabled}
              disabled={busy !== undefined}
              onChange={event => setPromptEnabled(event.target.checked)}
            />{t('memoryPromptEnabled')}
          </label>
          <p style={styles.muted}>{t('memoryPromptEnabledHint')}</p>
          <label style={{ ...styles.field, flex: '1 1 100%' }}>
            <span>{t('memoryPromptText')}</span>
            <textarea
              style={{ ...inputStyle(), minHeight: '220px', resize: 'vertical', fontFamily: 'inherit', lineHeight: '1.5' }}
              value={promptText}
              disabled={busy !== undefined}
              aria-required={promptEnabled ? true : undefined}
              aria-invalid={promptInvalid ? true : undefined}
              aria-describedby="vicissitude-plume-prompt-hint"
              onChange={event => setPromptText(event.target.value)}
            />
          </label>
          <p id="vicissitude-plume-prompt-hint" style={styles.muted}>{t('memoryPromptHint')}</p>
          {promptValidationMessage === undefined ? null : <div role="alert" style={styles.error}>{promptValidationMessage}</div>}
          <div style={styles.row}>
            <button
              type="button"
              style={buttonStyle()}
              disabled={busy !== undefined}
              title={t('memoryPromptRestoreDefaultHint')}
              onClick={() => { setPromptEnabled(true); setPromptText(DEFAULT_WIKI_MEMORY_PROMPT); setError(undefined) }}
            >{t('memoryPromptRestoreDefault')}</button>
            <button
              type="button"
              style={buttonStyle()}
              disabled={busy !== undefined || promptInvalid}
              aria-busy={busy === 'prompt' ? true : undefined}
              onClick={() => { void submitPrompt() }}
            >{busy === 'prompt' ? <span style={styles.buttonBusy}><Spinner />{t('memoryPromptSaving')}</span> : t('save')}</button>
            <button type="button" style={buttonStyle()} disabled={busy !== undefined} onClick={closePromptEditor}>{t('cancel')}</button>
          </div>
        </ModalDialog>
      ) : null}
      {showCredentialGuide ? <CredentialGuideDialog t={t} onClose={() => setShowCredentialGuide(false)} /> : null}
    </div>
  )
}
