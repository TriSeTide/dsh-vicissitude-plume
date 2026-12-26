/**
 * Browser-side Remote adapter for Vicissitude-Plume.
 * All data comes from Host RPC endpoints `vicissitudePlume/*`; the client
 * never reads repository files, Git, or the SQLite cache directly.
 * @module @trisetide/vicissitude-plume/client/api
 */

import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import { normalizeStoredPrompt } from '../prompt.ts'

export interface SyncState {
  readonly state: 'idle' | 'pending' | 'synced' | 'failed' | 'diverged'
  readonly lastError: string | null
  readonly lastErrorCode: string | null
  readonly lastAttemptAt: string | null
  readonly commitsAhead: number
}

export interface RepositoryPrompt {
  readonly text: string
}

export interface RepositoryPromptPatch {
  readonly text?: string
}

export interface SessionInjectionPatch {
  readonly injectMemoryPrompt?: boolean
  readonly injectOverview?: boolean
}

export interface RepoView {
  readonly repoId: string
  readonly name: string
  readonly kind: 'local' | 'remote'
  readonly location: string
  readonly localPath: string
  /** Default branch used when a tool/browser request omits `branch`. */
  readonly branch: string
  readonly credentialRef: string | null
  readonly autoPush: boolean
  readonly formatVersion: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly recovery?: string | null
  readonly sync: SyncState
  /** Per-branch sync state for non-default branches (default branch uses `sync`). */
  readonly branchSync: Readonly<Record<string, SyncState>>
  /** System prompt injected only while this repository is selected. */
  readonly prompt: RepositoryPrompt
  readonly locationDisplay: string
  readonly initialized: boolean
  readonly currentBranch: string | null
  readonly availableBranches: readonly string[]
  readonly head: string | null
  readonly dirty: boolean
  readonly ready: boolean
  readonly status: 'ready' | 'needs-auth' | 'sync-pending' | 'sync-failed' | 'diverged' | 'unavailable' | 'error'
  readonly lastError: string | null
  readonly commitsAhead: number
}

export interface CredentialView {
  readonly credentialId: string
  readonly name: string
  readonly type: 'https' | 'ssh'
  readonly username: string | null
  readonly host: string | null
  readonly createdAt: string
  readonly updatedAt: string
  readonly secretSet: boolean
}

export interface HostSnapshot {
  readonly repos: readonly RepoView[]
  readonly credentials: readonly CredentialView[]
  readonly stateDir: string
}
export interface PickerSnapshot {
  readonly sessionId: string
  readonly repoId: string | null
  readonly workspaceKey: string
  readonly injectMemoryPrompt: boolean
  readonly injectOverview: boolean
  readonly repos: readonly RepoView[]
}
export interface ConnectionTestResult { readonly ok: boolean; readonly message: string; readonly code?: string }
export interface CredentialLoginResult {
  readonly ok: boolean
  readonly message: string
  readonly code?: string
  readonly snapshot: HostSnapshot
}
export interface PageSummary {
  readonly pageId: string; readonly path: string; readonly title: string; readonly kind: string | null;
  readonly status: string; readonly revision: string; readonly aliases: readonly string[]; readonly sources: readonly string[]
}
export interface SearchItem {
  readonly pageId: string; readonly title: string; readonly path: string; readonly revision: string;
  readonly kind: string | null; readonly status: string; readonly aliases: readonly string[];
  readonly snippet: string; readonly matches: readonly string[]; readonly score: number
}
export interface SearchResponse {
  readonly repoId: string; readonly branch: string; readonly head: string; readonly query: string; readonly items: readonly SearchItem[];
  readonly total: number; readonly index: { readonly status: 'fresh' | 'rebuilt' }
}
export interface PageLink { readonly pageId: string; readonly label: string; readonly exists: boolean; readonly title: string | null; readonly status: string | null }
export interface Backlink { readonly pageId: string; readonly title: string; readonly path: string; readonly label: string }
export interface SourceRef { readonly sourceId: string; readonly available: boolean; readonly rawPath: string | null }
export interface PageRead {
  readonly kind: 'page'; readonly branch: string; readonly pageId: string; readonly title: string; readonly path: string;
  readonly pageKind?: string | null; readonly status: string; readonly aliases: readonly string[];
  readonly revision: string; readonly currentRevision: string; readonly isCurrent: boolean;
  readonly body: string; readonly offset: number; readonly totalChars: number; readonly truncated: boolean;
  readonly nextOffset: number | null; readonly links: readonly PageLink[]; readonly backlinks: readonly Backlink[];
  readonly invalidLinks: readonly string[]; readonly sources: readonly SourceRef[]
}
export interface SourceRead {
  readonly kind: 'source'; readonly branch: string; readonly sourceId: string; readonly source: Record<string, unknown>;
  readonly rawPath: string | null; readonly rawAvailable: boolean; readonly content?: string;
  readonly offset: number; readonly totalChars: number; readonly truncated: boolean; readonly nextOffset: number | null
}
export type ReadResult = PageRead | SourceRead
export interface HistoryVersion {
  readonly changeSetId: string; readonly revision: string | null; readonly previousRevision: string | null;
  readonly timestamp: number; readonly isoTime: string; readonly authorName: string; readonly authorEmail: string;
  readonly actorSession: string | null; readonly subject: string; readonly note: string | null; readonly diff: string; readonly isCurrent: boolean
}
export interface HistoryResult {
  readonly repoId: string; readonly branch: string; readonly pageId: string; readonly path: string; readonly versions: readonly HistoryVersion[];
  readonly total: number; readonly offset: number; readonly limit: number; readonly hasMore: boolean
}
export interface LintIssue { readonly code: string; readonly severity: 'error' | 'warning' | 'info'; readonly pageId?: string; readonly path?: string; readonly message: string }
export interface LintAdvisory { readonly code: string; readonly pageId?: string; readonly path?: string; readonly message: string }
export interface LintResult {
  readonly repoId: string; readonly branch: string; readonly head: string; readonly availableBranches: readonly string[]; readonly ok: boolean; readonly issues: readonly LintIssue[];
  readonly advisory: readonly LintAdvisory[]; readonly counts: Record<string, number>;
  readonly index: { readonly exists: boolean; readonly fresh: boolean; readonly pages: number; readonly builtAt: string | null } | null;
  readonly pageCount: number; readonly sourceCount: number
}
export interface BrowseResult { readonly repoId: string; readonly branch: string; readonly head: string; readonly availableBranches: readonly string[]; readonly pages: readonly PageSummary[] }
export interface GraphNode {
  readonly pageId: string; readonly title: string; readonly path: string; readonly kind: string | null; readonly status: string;
  readonly aliases: readonly string[]; readonly degree: number; readonly inDegree: number; readonly outDegree: number;
  readonly linkCount: number; readonly backlinkCount: number; readonly sourceCount: number; readonly orphan: boolean
}
export interface GraphLink { readonly source: string; readonly target: string; readonly label: string }
export interface GraphSourceLink { readonly pageId: string; readonly sourceId: string; readonly available: boolean }
export interface GraphKindCount { readonly kind: string; readonly count: number }
export interface WikiGraph {
  readonly repoId: string; readonly branch: string; readonly head: string; readonly availableBranches: readonly string[]; readonly includeArchived: boolean;
  readonly nodes: readonly GraphNode[]; readonly links: readonly GraphLink[]; readonly sourceLinks: readonly GraphSourceLink[]; readonly kinds: readonly GraphKindCount[];
  readonly stats: { readonly pageCount: number; readonly linkCount: number; readonly orphanCount: number; readonly sourceCount: number }
}
export interface GraphQueryInput { readonly repoId: string; readonly branch?: string; readonly includeArchived?: boolean }

export interface RepositoryInputDraft {
  readonly name: string; readonly location: string; readonly branch?: string;
  readonly credentialRef?: string | null; readonly autoPush?: boolean
}
export interface RepositoryPatchDraft {
  readonly name?: string; readonly branch?: string; readonly credentialRef?: string | null; readonly autoPush?: boolean; readonly prompt?: RepositoryPromptPatch
}
export interface CredentialDraft { readonly name: string; readonly type: 'https' | 'ssh'; readonly username?: string | null; readonly host?: string | null }

export class VicissitudePlumeRemoteError extends Error {
  constructor(readonly code: string, message: string, readonly details: Readonly<Record<string, unknown>> = {}) {
    super(message)
    this.name = 'VicissitudePlumeRemoteError'
  }
}

export const ENDPOINTS = {
  state: 'vicissitudePlume/state', addRepo: 'vicissitudePlume/addRepo', updateRepo: 'vicissitudePlume/updateRepo',
  setRepoPrompt: 'vicissitudePlume/setRepoPrompt', deleteRepo: 'vicissitudePlume/deleteRepo', retrySync: 'vicissitudePlume/retrySync', pullRepo: 'vicissitudePlume/pullRepo', repairRepo: 'vicissitudePlume/repairRepo',
  testConnection: 'vicissitudePlume/testConnection', testRepo: 'vicissitudePlume/testRepo',
  addCredential: 'vicissitudePlume/addCredential', updateCredential: 'vicissitudePlume/updateCredential',
  setCredentialSecret: 'vicissitudePlume/setCredentialSecret', clearCredentialSecret: 'vicissitudePlume/clearCredentialSecret',
  deleteCredential: 'vicissitudePlume/deleteCredential',
  loginCredential: 'vicissitudePlume/loginCredential',
  getSessionRepo: 'vicissitudePlume/getSessionRepo', setSessionRepo: 'vicissitudePlume/setSessionRepo',
  setSessionInjection: 'vicissitudePlume/setSessionInjection',
  browse: 'vicissitudePlume/browse', browserSearch: 'vicissitudePlume/browserSearch',
  browserRead: 'vicissitudePlume/browserRead', browserHistory: 'vicissitudePlume/browserHistory', browserLint: 'vicissitudePlume/browserLint',
  browserGraph: 'vicissitudePlume/browserGraph',
} as const

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

function normalizeRepoViews(value: unknown): RepoView[] {
  if (!Array.isArray(value)) return []
  return value.map((entry): RepoView => {
    const repo = recordOf(entry)
    return {
      ...(entry as RepoView),
      prompt: normalizeStoredPrompt(repo['prompt']),
      availableBranches: Array.isArray(repo['availableBranches'])
        ? repo['availableBranches'].filter((item): item is string => typeof item === 'string')
        : [],
      branchSync: typeof repo['branchSync'] === 'object' && repo['branchSync'] !== null && !Array.isArray(repo['branchSync'])
        ? repo['branchSync'] as Record<string, SyncState>
        : {},
    }
  })
}

export function normalizeSnapshot(value: unknown): HostSnapshot {
  const raw = recordOf(value)
  return {
    repos: normalizeRepoViews(raw['repos']),
    credentials: Array.isArray(raw['credentials'])
      ? (raw['credentials'] as CredentialView[]).map(entry => ({
          ...entry,
          host: typeof entry.host === 'string' ? entry.host : null,
        }))
      : [],
    stateDir: typeof raw['stateDir'] === 'string' ? raw['stateDir'] : '',
  }
}

export function normalizePicker(value: unknown): PickerSnapshot {
  const raw = recordOf(value)
  return {
    sessionId: typeof raw['sessionId'] === 'string' ? raw['sessionId'] : '',
    repoId: typeof raw['repoId'] === 'string' ? raw['repoId'] : null,
    workspaceKey: typeof raw['workspaceKey'] === 'string' ? raw['workspaceKey'] : '',
    injectMemoryPrompt: typeof raw['injectMemoryPrompt'] === 'boolean' ? raw['injectMemoryPrompt'] : true,
    injectOverview: typeof raw['injectOverview'] === 'boolean' ? raw['injectOverview'] : true,
    repos: normalizeRepoViews(raw['repos']),
  }
}

export interface VicissitudePlumeApi {
  state(signal: AbortSignal): Promise<HostSnapshot>
  addRepo(input: RepositoryInputDraft, signal: AbortSignal): Promise<HostSnapshot>
  updateRepo(repoId: string, patch: RepositoryPatchDraft, signal: AbortSignal): Promise<HostSnapshot>
  setRepoPrompt(repoId: string, prompt: RepositoryPrompt, signal: AbortSignal): Promise<HostSnapshot>
  deleteRepo(repoId: string, signal: AbortSignal): Promise<HostSnapshot>
  retrySync(repoId: string, signal: AbortSignal, branch?: string): Promise<HostSnapshot>
  pullRepo(repoId: string, signal: AbortSignal, branch?: string): Promise<HostSnapshot>
  repairRepo(repoId: string, signal: AbortSignal): Promise<HostSnapshot>
  testConnection(location: string, credentialRef: string | null, signal: AbortSignal): Promise<ConnectionTestResult>
  testRepo(repoId: string, signal: AbortSignal): Promise<ConnectionTestResult>
  addCredential(input: CredentialDraft, signal: AbortSignal): Promise<HostSnapshot>
  updateCredential(credentialId: string, input: CredentialDraft, signal: AbortSignal): Promise<HostSnapshot>
  setCredentialSecret(credentialId: string, secret: string, signal: AbortSignal): Promise<HostSnapshot>
  clearCredentialSecret(credentialId: string, signal: AbortSignal): Promise<HostSnapshot>
  deleteCredential(credentialId: string, signal: AbortSignal): Promise<HostSnapshot>
  loginCredential(credentialId: string, signal: AbortSignal): Promise<CredentialLoginResult>
  getSessionRepo(sessionId: string, signal: AbortSignal): Promise<PickerSnapshot>
  setSessionRepo(sessionId: string, repoId: string | null, signal: AbortSignal): Promise<PickerSnapshot>
  setSessionInjection(sessionId: string, patch: SessionInjectionPatch, signal: AbortSignal): Promise<PickerSnapshot>
  browse(input: { repoId: string; includeArchived?: boolean; branch?: string }, signal: AbortSignal): Promise<BrowseResult>
  search(input: { repoId: string; query: string; kind?: string; includeArchived?: boolean; limit?: number; after?: string; before?: string; branch?: string }, signal: AbortSignal): Promise<SearchResponse>
  read(input: { repoId: string; ref: string; revision?: string; offset?: number; limit?: number; branch?: string }, signal: AbortSignal): Promise<ReadResult>
  history(input: { repoId: string; pageId: string; limit?: number; offset?: number; branch?: string }, signal: AbortSignal): Promise<HistoryResult>
  lint(input: { repoId: string; branch?: string }, signal: AbortSignal): Promise<LintResult>
  graph(input: GraphQueryInput, signal: AbortSignal): Promise<WikiGraph>
}

export function createVicissitudePlumeApi(rpc: Pick<ClientConnectionRpc, 'call'>): VicissitudePlumeApi {
  async function invoke(endpoint: string, args: object, signal: AbortSignal): Promise<unknown> {
    const result = await rpc.call('/api', endpoint, { args }, signal)
    signal.throwIfAborted()
    if (!result.ok) {
      const details = typeof result.error.details === 'object' && result.error.details !== null
        ? result.error.details as Record<string, unknown>
        : {}
      throw new VicissitudePlumeRemoteError(result.error.code, result.error.message, details)
    }
    return result.value
  }
  const snapshot = async (endpoint: string, args: object, signal: AbortSignal): Promise<HostSnapshot> =>
    normalizeSnapshot(await invoke(endpoint, args, signal))
  return {
    state: async signal => snapshot(ENDPOINTS.state, {}, signal),
    addRepo: async (input, signal) => snapshot(ENDPOINTS.addRepo, { input }, signal),
    updateRepo: async (repoId, patch, signal) => snapshot(ENDPOINTS.updateRepo, { input: { repoId, patch } }, signal),
    setRepoPrompt: async (repoId, prompt, signal) => snapshot(ENDPOINTS.setRepoPrompt, { input: { repoId, prompt } }, signal),
    deleteRepo: async (repoId, signal) => snapshot(ENDPOINTS.deleteRepo, { repoId }, signal),
    retrySync: async (repoId, signal, branch) => snapshot(ENDPOINTS.retrySync, branch === undefined ? { repoId } : { repoId, branch }, signal),
    pullRepo: async (repoId, signal, branch) => snapshot(ENDPOINTS.pullRepo, branch === undefined ? { repoId } : { repoId, branch }, signal),
    repairRepo: async (repoId, signal) => snapshot(ENDPOINTS.repairRepo, { repoId }, signal),
    testConnection: async (location, credentialRef, signal) => await invoke(ENDPOINTS.testConnection, { input: { location, credentialRef } }, signal) as ConnectionTestResult,
    testRepo: async (repoId, signal) => await invoke(ENDPOINTS.testRepo, { repoId }, signal) as ConnectionTestResult,
    addCredential: async (input, signal) => snapshot(ENDPOINTS.addCredential, { input }, signal),
    updateCredential: async (credentialId, input, signal) => snapshot(ENDPOINTS.updateCredential, { input: { credentialId, ...input } }, signal),
    setCredentialSecret: async (credentialId, secret, signal) => snapshot(ENDPOINTS.setCredentialSecret, { input: { credentialId, secret } }, signal),
    clearCredentialSecret: async (credentialId, signal) => snapshot(ENDPOINTS.clearCredentialSecret, { credentialId }, signal),
    deleteCredential: async (credentialId, signal) => snapshot(ENDPOINTS.deleteCredential, { credentialId }, signal),
    loginCredential: async (credentialId, signal) => {
      const raw = recordOf(await invoke(ENDPOINTS.loginCredential, { credentialId }, signal))
      return {
        ok: raw['ok'] === true,
        message: typeof raw['message'] === 'string' ? raw['message'] : '',
        ...(typeof raw['code'] === 'string' ? { code: raw['code'] } : {}),
        snapshot: normalizeSnapshot(raw['snapshot']),
      }
    },
    getSessionRepo: async (sessionId, signal) => normalizePicker(await invoke(ENDPOINTS.getSessionRepo, { sessionId }, signal)),
    setSessionRepo: async (sessionId, repoId, signal) => normalizePicker(await invoke(ENDPOINTS.setSessionRepo, { input: { sessionId, repoId } }, signal)),
    setSessionInjection: async (sessionId, patch, signal) => normalizePicker(await invoke(ENDPOINTS.setSessionInjection, { input: { sessionId, ...patch } }, signal)),
    browse: async (input, signal) => {
      const raw = recordOf(await invoke(ENDPOINTS.browse, { input }, signal))
      return {
        repoId: input.repoId,
        branch: typeof raw['branch'] === 'string' ? raw['branch'] : (input.branch ?? ''),
        head: typeof raw['head'] === 'string' ? raw['head'] : '',
        availableBranches: Array.isArray(raw['availableBranches']) ? raw['availableBranches'] as string[] : [],
        pages: Array.isArray(raw['pages']) ? raw['pages'] as PageSummary[] : [],
      }
    },
    search: async (input, signal) => await invoke(ENDPOINTS.browserSearch, { input }, signal) as SearchResponse,
    read: async (input, signal) => await invoke(ENDPOINTS.browserRead, { input }, signal) as ReadResult,
    history: async (input, signal) => await invoke(ENDPOINTS.browserHistory, { input }, signal) as HistoryResult,
    lint: async (input, signal) => await invoke(ENDPOINTS.browserLint, { input }, signal) as LintResult,
    graph: async (input, signal) => await invoke(ENDPOINTS.browserGraph, { input }, signal) as WikiGraph,
  }
}

export function messageOf(cause: unknown): string {
  if (cause instanceof VicissitudePlumeRemoteError) {
    return cause.code === '' ? cause.message : `${cause.message} (${cause.code})`
  }
  return cause instanceof Error ? cause.message : String(cause)
}

/** Label key for a repo status chip. */
export const REPO_STATUS_KEYS = {
  ready: 'statusReady', 'needs-auth': 'statusNeedsAuth', 'sync-pending': 'statusSyncPending',
  'sync-failed': 'statusSyncFailed', diverged: 'statusDiverged', unavailable: 'statusUnavailable', error: 'statusError',
} as const
