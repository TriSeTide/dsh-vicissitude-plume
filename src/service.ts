/**
 * Host service of Vicissitude-Plume: composes state, repositories, sessions,
 * tools and the read-only browser RPC surface. Every Remote method is also
 * callable from the Web Client through the Connection RPC namespace
 * `vicissitudePlume`.
 * @module @trisetide/vicissitude-plume/service
 */

import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { WikiError, errorCode, errorMessage, type WikiErrorCode } from './errors.ts'
import { StateStore, nowIso } from './state.ts'
import type { CredentialView, RepositoryInput, RepositoryPatch, RepositoryPrompt, RepoView, SessionInjectionPatch } from './types.ts'
import { WIKI_TOOL_NAMES, WIKI_TOOL_NAME_ZH } from './types.ts'
import { CredentialService, type CredentialInput } from './repo/credentials.ts'
import { GitAskpass } from './repo/git.ts'
import { RepoManager, type ConnectionTestResult } from './repo/manager.ts'
import { SessionLocator } from './session/locator.ts'
import { SessionBindings } from './session/bindings.ts'
import { ToolGate } from './session/tool-gate.ts'
import { WikiPromptInjector } from './session/prompt-injection.ts'
import { validateRepositoryPrompt } from './prompt.ts'
import { SearchService, type SearchInput, type SearchResponse } from './wiki/search.ts'
import { WikiService, type HistoryInput, type ReadInput } from './wiki/service.ts'
import { executeWikiCommit, type WikiCommitInput, type WikiCommitResult } from './wiki/commit.ts'
import { defineWikiTools } from './tools.ts'
import { reconcileBeforeWrite } from './repo/reconcile.ts'

export interface HostSnapshot {
  readonly repos: readonly RepoView[]
  readonly credentials: readonly CredentialView[]
  readonly stateDir: string
}

export interface CredentialLoginResult {
  readonly ok: boolean
  readonly message: string
  readonly code?: string
  readonly snapshot: HostSnapshot
}

export interface PickerSnapshot {
  readonly sessionId: string
  readonly repoId: string | null
  readonly workspaceKey: string
  readonly injectMemoryPrompt: boolean
  readonly injectOverview: boolean
  readonly repos: readonly RepoView[]
}

function fail(error: unknown): never {
  if (error instanceof RemoteError) throw error
  if (error instanceof WikiError) {
    throw new RemoteError(`vicissitudePlume/${error.code as WikiErrorCode}`, error.message, { ...error.details })
  }
  // The Connection client requires error.details to be an object; undefined
  // makes it reject the whole envelope and hide the real failure.
  throw new RemoteError('vicissitudePlume/WIKI_INTERNAL', errorMessage(error), {})
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new WikiError('WIKI_INVALID_INPUT', `${label} is required`)
  return value.trim()
}

export class VicissitudePlumeService extends TypertRemoteService {
  readonly store: StateStore
  readonly credentials: CredentialService
  readonly manager: RepoManager
  readonly search: SearchService
  readonly wiki: WikiService
  readonly locator: SessionLocator
  readonly bindings: SessionBindings
  readonly gate: ToolGate
  readonly prompt: WikiPromptInjector
  readonly askpass: GitAskpass
  private readonly locks = new Map<string, Promise<void>>()
  private readonly lifetime = new AbortController()
  private started = false

  constructor(override readonly ctx: Context, readonly config: { readonly stateDir: string }) {
    super(ctx, 'vicissitudePlume', { namespace: 'vicissitudePlume' })
    this.askpass = new GitAskpass(config.stateDir)
    this.store = new StateStore(config.stateDir)
    this.credentials = new CredentialService(ctx, this.store)
    this.manager = new RepoManager({
      stateDir: config.stateDir, store: this.store, credentials: this.credentials, askpass: this.askpass,
    })
    this.search = new SearchService(this.manager)
    this.wiki = new WikiService(this.manager, this.search)
    this.locator = new SessionLocator(ctx)
    this.bindings = new SessionBindings(this.store, this.locator)
    this.gate = new ToolGate(ctx, this.bindings)
    this.prompt = new WikiPromptInjector(ctx, this.bindings, this.manager)
  }

  /** Wait for state and register tools/listeners; called once from apply(). */
  async init(): Promise<void> {
    if (this.started) return
    this.started = true
    await this.store.ready
    for (const tool of defineWikiTools(this)) {
      this.ctx.effect(() => this.ctx.tools.register(tool), `vicissitude-plume.tool:${tool.name}`)
    }
    this.ctx.effect(() => () => {
      this.lifetime.abort()
      this.prompt.dispose()
      this.gate.dispose()
    }, 'vicissitude-plume.lifetime')
    this.ctx.on('session/created', (session) => {
      void this.bindings.ensure(session.id, session.header.cwd).catch(() => undefined)
    })
    this.ctx.effect(() => () => { /* listeners are owned by ctx and disposed with it */ }, 'vicissitude-plume.listeners')
    // Optional pure display metadata: no hard dependency on Relentless-Sword.
    this.ctx.inject(['relentlessSword'], (scope) => {
      const port = scope.get('relentlessSword') as
        | { registerToolName?(toolId: string, nameZh: string): unknown }
        | undefined
      if (port?.registerToolName === undefined) return
      for (const [toolId, nameZh] of Object.entries(WIKI_TOOL_NAME_ZH)) {
        scope.effect(() => {
          const result = port.registerToolName!(toolId, nameZh)
          return typeof result === 'function' ? result as () => void : () => undefined
        }, `vicissitude-plume.tool-name:${toolId}`)
      }
    })
    await this.gate.start()
    await this.prompt.start()
  }

  private emitChange(action: string, extra: Record<string, unknown> = {}): void {
    try {
      ;(this.ctx.emit as (event: string, payload: unknown) => void)('vicissitude-plume/change', { action, ...extra, at: nowIso() })
    } catch { /* host event is advisory */ }
  }

  /** Run a repository-mutating callback under the in-process repository lock. */
  async withRepoLock<T>(repoId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(repoId) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => { release = resolve })
    this.locks.set(repoId, previous.then(() => current))
    await previous
    try {
      return await task()
    } finally {
      release()
    }
  }

  private async snapshot(): Promise<HostSnapshot> {
    return {
      repos: await this.manager.listViews(),
      credentials: await this.credentials.listViews(),
      stateDir: this.config.stateDir,
    }
  }

  // ── Snapshot / settings RPC ───────────────────────────────────────────

  /** Read the complete secret-free settings snapshot. */
  @Remote('state')
  async state(): Promise<HostSnapshot> {
    try { return await this.snapshot() } catch (error: unknown) { fail(error) }
  }

  /** Add and initialize (or validate) a local/remote Wiki repository. */
  @Remote('addRepo')
  async addRepo(input: RepositoryInput): Promise<HostSnapshot> {
    try {
      await this.manager.addRepository(input)
      await this.prompt.refreshAll()
      this.emitChange('repo-added')
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Edit name, branch, credential reference, or autoPush of a repository. */
  @Remote('updateRepo')
  async updateRepo(input: { repoId: string; patch: RepositoryPatch }): Promise<HostSnapshot> {
    try {
      const repoId = nonEmptyString(input.repoId, 'repoId')
      const patch = input.patch ?? {}
      await this.manager.updateRepository(repoId, patch)
      await this.prompt.refreshAll()
      this.emitChange('repo-updated', { repoId })
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Save one repository's memory prompt configuration. */
  @Remote('setRepoPrompt')
  async setRepoPrompt(input: { repoId: string; prompt: RepositoryPrompt }): Promise<HostSnapshot> {
    try {
      const repoId = nonEmptyString(input.repoId, 'repoId')
      const validated = validateRepositoryPrompt(input.prompt)
      if (!validated.ok) throw new WikiError('WIKI_INVALID_INPUT', validated.message)
      await this.manager.updateRepository(repoId, { prompt: validated.prompt })
      await this.prompt.refreshAll()
      this.emitChange('repo-prompt-updated', { repoId })
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Delete repository configuration (files and bindings are kept). */
  @Remote('deleteRepo')
  async deleteRepo(repoId: string): Promise<HostSnapshot> {
    try {
      await this.manager.removeRepository(nonEmptyString(repoId, 'repoId'))
      await this.prompt.refreshAll()
      this.emitChange('repo-deleted', { repoId })
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Retry a pending push without pull/rebase/force. */
  @Remote('retrySync')
  async retrySync(repoId: string, branch?: string): Promise<HostSnapshot> {
    try {
      await this.manager.retrySync(nonEmptyString(repoId, 'repoId'), branch)
      this.emitChange('repo-synced', { repoId, ...(branch === undefined ? {} : { branch }) })
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Retry safe reconciliation of a pending commit / recovery marker without ever forcing a checkout. */
  @Remote('repairRepo')
  async repairRepo(repoId: string): Promise<HostSnapshot> {
    try {
      const repoIdValue = nonEmptyString(repoId, 'repoId')
      await this.withRepoLock(repoIdValue, async () => {
        await reconcileBeforeWrite({ manager: this.manager, search: this.search }, repoIdValue, undefined, this.lifetime.signal)
      })
      this.emitChange('repo-repaired', { repoId: repoIdValue })
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Test a remote location with an optional stored credential. */
  @Remote('testConnection')
  async testConnection(input: { location: string; credentialRef?: string | null }): Promise<ConnectionTestResult> {
    try {
      return await this.manager.testConnection(input)
    } catch (error: unknown) {
      return { ok: false, message: errorMessage(error), code: errorCode(error) }
    }
  }

  /** Test one configured repository's remote. */
  @Remote('testRepo')
  async testRepo(repoId: string): Promise<ConnectionTestResult> {
    try { return await this.manager.testRepository(repoId) } catch (error: unknown) { return { ok: false, message: redactErrorMessage(error), code: errorCode(error) } }
  }

  /** Add a reusable Git credential profile (secret is set separately). */
  @Remote('addCredential')
  async addCredential(input: CredentialInput): Promise<HostSnapshot> {
    try {
      await this.credentials.create(input)
      this.emitChange('credential-added')
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Edit a credential profile's non-secret fields. */
  @Remote('updateCredential')
  async updateCredential(input: CredentialInput & { credentialId: string }): Promise<HostSnapshot> {
    try {
      await this.credentials.update(nonEmptyString(input.credentialId, 'credentialId'), input)
      this.emitChange('credential-updated')
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Store an HTTPS credential secret in the DSH credentials service. */
  @Remote('setCredentialSecret')
  async setCredentialSecret(input: { credentialId: string; secret: string }): Promise<HostSnapshot> {
    try {
      if (typeof input.secret !== 'string') throw new WikiError('WIKI_INVALID_INPUT', 'secret must be a string')
      await this.credentials.setSecret(nonEmptyString(input.credentialId, 'credentialId'), input.secret)
      this.emitChange('credential-secret-updated')
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Remove an HTTPS credential secret. */
  @Remote('clearCredentialSecret')
  async clearCredentialSecret(credentialId: string): Promise<HostSnapshot> {
    try {
      await this.credentials.clearSecret(nonEmptyString(credentialId, 'credentialId'))
      this.emitChange('credential-secret-cleared')
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /** Delete an unreferenced credential profile and its stored secret. */
  @Remote('deleteCredential')
  async deleteCredential(credentialId: string): Promise<HostSnapshot> {
    try {
      await this.credentials.delete(nonEmptyString(credentialId, 'credentialId'))
      this.emitChange('credential-deleted')
      return await this.snapshot()
    } catch (error: unknown) { fail(error) }
  }

  /**
   * Ask the system Git credential helper (GUI or terminal prompt as configured
   * by Git) to sign in for an HTTPS credential, then persist only its username
   * and token through the DSH credentials service.
   */
  @Remote('loginCredential')
  async loginCredential(credentialId: string): Promise<CredentialLoginResult> {
    try {
      const id = nonEmptyString(credentialId, 'credentialId')
      const outcome = await this.credentials.loginWithSystemGit(id, this.config.stateDir, this.lifetime.signal)
      if (outcome.ok) this.emitChange('credential-logged-in', { credentialId: id })
      return {
        ok: outcome.ok,
        message: outcome.message,
        ...(outcome.code === undefined ? {} : { code: outcome.code }),
        snapshot: await this.snapshot(),
      }
    } catch (error: unknown) { fail(error) }
  }

  // ── Session selection RPC ─────────────────────────────────────────────

  /** Resolve a Session's selected repository, inheriting the workspace default when new. */
  @Remote('getSessionRepo')
  async getSessionRepo(sessionId: string): Promise<PickerSnapshot> {
    try {
      const binding = await this.bindings.ensureBinding(sessionId)
      const workspaceKey = await this.locator.workspaceKeyFor(sessionId)
      return {
        sessionId, repoId: binding.repoId, workspaceKey,
        injectMemoryPrompt: binding.injectMemoryPrompt, injectOverview: binding.injectOverview,
        repos: await this.manager.listViews(),
      }
    } catch (error: unknown) { fail(error) }
  }

  /** Change one Session's repository and update the workspace default; null means no Wiki. */
  @Remote('setSessionRepo')
  async setSessionRepo(input: { sessionId: string; repoId: string | null }): Promise<PickerSnapshot> {
    try {
      const sessionId = nonEmptyString(input.sessionId, 'sessionId')
      const repoId = input.repoId === null ? null : nonEmptyString(input.repoId, 'repoId')
      if (repoId !== null) await this.manager.requireRecord(repoId)
      await this.bindings.setSessionRepo(sessionId, repoId)
      await this.prompt.refreshSession(sessionId)
      await this.gate.reconcileSession(sessionId)
      this.emitChange('session-repo-changed', { sessionId, repoId })
      return await this.getSessionRepo(sessionId)
    } catch (error: unknown) { fail(error) }
  }

  /** Change one Session's independent prompt/overview injection switches. */
  @Remote('setSessionInjection')
  async setSessionInjection(input: { sessionId: string; injectMemoryPrompt?: boolean; injectOverview?: boolean }): Promise<PickerSnapshot> {
    try {
      const sessionId = nonEmptyString(input.sessionId, 'sessionId')
      if (input.injectMemoryPrompt !== undefined && typeof input.injectMemoryPrompt !== 'boolean') {
        throw new WikiError('WIKI_INVALID_INPUT', 'injectMemoryPrompt must be a boolean')
      }
      if (input.injectOverview !== undefined && typeof input.injectOverview !== 'boolean') {
        throw new WikiError('WIKI_INVALID_INPUT', 'injectOverview must be a boolean')
      }
      const patch: SessionInjectionPatch = {
        ...(input.injectMemoryPrompt === undefined ? {} : { injectMemoryPrompt: input.injectMemoryPrompt }),
        ...(input.injectOverview === undefined ? {} : { injectOverview: input.injectOverview }),
      }
      await this.bindings.setSessionInjections(sessionId, patch)
      await this.prompt.refreshSession(sessionId)
      this.emitChange('session-injection-changed', { sessionId, ...patch })
      return await this.getSessionRepo(sessionId)
    } catch (error: unknown) { fail(error) }
  }

  // ── Read-only browser RPC ─────────────────────────────────────────────

  @Remote('browse')
  async browse(input: { repoId: string; includeArchived?: boolean; branch?: string }): Promise<Awaited<ReturnType<WikiService['listPages']>>> {
    try { return await this.wiki.listPages(nonEmptyString(input.repoId, 'repoId'), input.includeArchived === true, input.branch, this.lifetime.signal) } catch (error: unknown) { fail(error) }
  }

  @Remote('browserSearch')
  async browserSearch(input: { repoId: string } & SearchInput): Promise<SearchResponse> {
    try {
      return await this.search.search(nonEmptyString(input.repoId, 'repoId'), {
        query: input.query,
        ...(input.branch === undefined ? {} : { branch: input.branch }),
        ...(input.kind === undefined ? {} : { kind: input.kind }),
        ...(input.includeArchived === undefined ? {} : { includeArchived: input.includeArchived }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(input.after === undefined ? {} : { after: input.after }),
        ...(input.before === undefined ? {} : { before: input.before }),
      }, this.lifetime.signal)
    } catch (error: unknown) { fail(error) }
  }

  @Remote('browserRead')
  async browserRead(input: { repoId: string } & ReadInput): Promise<unknown> {
    try {
      return await this.wiki.read(nonEmptyString(input.repoId, 'repoId'), {
        ref: input.ref,
        ...(input.branch === undefined ? {} : { branch: input.branch }),
        ...(input.revision === undefined ? {} : { revision: input.revision }),
        ...(input.offset === undefined ? {} : { offset: input.offset }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      }, this.lifetime.signal)
    } catch (error: unknown) { fail(error) }
  }

  @Remote('browserHistory')
  async browserHistory(input: { repoId: string } & HistoryInput): Promise<unknown> {
    try {
      return await this.wiki.history(nonEmptyString(input.repoId, 'repoId'), {
        pageId: input.pageId,
        ...(input.branch === undefined ? {} : { branch: input.branch }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        ...(input.offset === undefined ? {} : { offset: input.offset }),
      }, this.lifetime.signal)
    } catch (error: unknown) { fail(error) }
  }

  @Remote('browserLint')
  async browserLint(input: { repoId: string; branch?: string }): Promise<unknown> {
    try { return await this.wiki.lint(nonEmptyString(input.repoId, 'repoId'), input.branch, this.lifetime.signal) } catch (error: unknown) { fail(error) }
  }

  // ── Model tool backends ───────────────────────────────────────────────

  private async repoForTool(sessionId: string | undefined, hasToolStep: boolean): Promise<string> {
    if (sessionId === undefined || sessionId === '') throw new WikiError('WIKI_ACTOR_REQUIRED', 'Wiki tools require a calling Session')
    const repoId = await this.gate.repoForCall(sessionId, hasToolStep)
    if (repoId === null) throw new WikiError('WIKI_NO_REPO_SELECTED', 'this Session has no Wiki repository selected; choose one in the Wiki repository picker')
    const record = await this.manager.getRecord(repoId)
    if (record === undefined) throw new WikiError('WIKI_REPO_UNAVAILABLE', `the selected Wiki repository is unavailable: ${repoId}`)
    return repoId
  }

  /** Backend of wiki_search. */
  async toolSearch(sessionId: string | undefined, hasToolStep: boolean, input: SearchInput, signal: AbortSignal): Promise<SearchResponse> {
    const repoId = await this.repoForTool(sessionId, hasToolStep)
    return await this.search.search(repoId, input, signal)
  }

  /** Backend of wiki_read. */
  async toolRead(sessionId: string | undefined, hasToolStep: boolean, input: ReadInput, signal: AbortSignal): Promise<unknown> {
    const repoId = await this.repoForTool(sessionId, hasToolStep)
    return await this.wiki.read(repoId, input, signal)
  }

  /** Backend of wiki_history. */
  async toolHistory(sessionId: string | undefined, hasToolStep: boolean, input: HistoryInput, signal: AbortSignal): Promise<unknown> {
    const repoId = await this.repoForTool(sessionId, hasToolStep)
    return await this.wiki.history(repoId, input, signal)
  }

  /** Backend of wiki_lint. */
  async toolLint(sessionId: string | undefined, hasToolStep: boolean, input: { readonly branch?: unknown }, signal: AbortSignal): Promise<unknown> {
    const repoId = await this.repoForTool(sessionId, hasToolStep)
    return await this.wiki.lint(repoId, input.branch, signal)
  }

  /** Backend of wiki_commit (the only writing tool). */
  async toolCommit(sessionId: string | undefined, hasToolStep: boolean, input: WikiCommitInput, signal: AbortSignal): Promise<WikiCommitResult> {
    if (sessionId === undefined || sessionId === '') throw new WikiError('WIKI_ACTOR_REQUIRED', 'wiki_commit requires a calling Session')
    const repoId = await this.repoForTool(sessionId, hasToolStep)
    const result = await this.withRepoLock(repoId, async () =>
      await executeWikiCommit({ manager: this.manager, search: this.search, repoId, sessionId }, input, signal))
    await this.prompt.refreshAll()
    this.emitChange('tool-commit', {
      repoId, branch: result.branch, createdBranch: result.createdBranch, replayed: result.replayed, changeSetId: result.changeSetId,
    })
    return result
  }
}

function redactErrorMessage(error: unknown): string {
  const message = errorMessage(error)
  return message.replace(/https?:\/\/[^\s'"]+/g, match => match.replace(/\/\/[^/@]+@/, '//***@'))
}

export { WIKI_TOOL_NAMES }
