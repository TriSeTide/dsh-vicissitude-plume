/**
 * Per-session repository bindings, injection switches, and workspace defaults.
 * New sessions inherit only the workspace default repoId; injection switches
 * always start true and stay session-scoped. Switching a session updates its
 * binding and the workspace default without touching any other session.
 * @module @trisetide/vicissitude-plume/session/bindings
 */

import type { StateStore } from '../state.ts'
import { nowIso } from '../state.ts'
import type { BindingEntry, SessionInjectionPatch } from '../types.ts'
import type { SessionLocator } from './locator.ts'

export class SessionBindings {
  constructor(private readonly store: StateStore, private readonly locator: SessionLocator) {}

  private readonly loadedAt = Date.now()

  /**
   * Ensure a binding exists for a session. A missing binding inherits the
   * workspace default repoId ONLY for sessions created after this plugin instance
   * loaded; pre-existing sessions without a record become null. Injection
   * switches always start true and are never inherited from another session.
   */
  async ensureBinding(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<BindingEntry> {
    const before = await this.store.read()
    const existing = before.bindings[sessionId]
    if (existing !== undefined) return existing
    const createdAt = await this.locator.createdAtFor(sessionId)
    const isNew = createdAt === undefined ? false : createdAt >= this.loadedAt
    let initial: string | null = null
    if (isNew) {
      const workspaceKey = await this.locator.workspaceKeyFor(sessionId, cwdHint, signal)
      initial = before.defaults[workspaceKey]?.repoId ?? null
    }
    let actual: BindingEntry = { repoId: initial, injectMemoryPrompt: true, injectOverview: true, updatedAt: nowIso() }
    await this.store.mutate((draft) => {
      const current = draft.bindings[sessionId]
      if (current !== undefined) { actual = current; return }
      const entry: BindingEntry = { repoId: initial, injectMemoryPrompt: true, injectOverview: true, updatedAt: nowIso() }
      draft.bindings[sessionId] = entry
      actual = entry
    })
    return actual
  }

  /** Ensure a binding and return its repoId (tool gate and callers that only need selection). */
  async ensure(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null> {
    return (await this.ensureBinding(sessionId, cwdHint, signal)).repoId
  }

  /** Current binding repoId (ensuring inheritance first). */
  async repoFor(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null> {
    return await this.ensure(sessionId, cwdHint, signal)
  }

  /** Change one session's selection and workspace default, including null; keep session switches. */
  async setSessionRepo(sessionId: string, repoId: string | null, cwdHint?: string, signal?: AbortSignal): Promise<{ repoId: string | null; workspaceKey: string }> {
    const workspaceKey = await this.locator.workspaceKeyFor(sessionId, cwdHint, signal)
    await this.store.mutate((draft) => {
      const now = nowIso()
      const current = draft.bindings[sessionId]
      draft.bindings[sessionId] = {
        repoId,
        injectMemoryPrompt: current?.injectMemoryPrompt ?? true,
        injectOverview: current?.injectOverview ?? true,
        updatedAt: now,
      }
      draft.defaults[workspaceKey] = { repoId, updatedAt: now }
    })
    return { repoId, workspaceKey }
  }

  /** Change one session's injection switches without touching its repo or workspace defaults. */
  async setSessionInjections(sessionId: string, patch: SessionInjectionPatch, cwdHint?: string, signal?: AbortSignal): Promise<BindingEntry> {
    await this.ensureBinding(sessionId, cwdHint, signal)
    let actual: BindingEntry | undefined
    await this.store.mutate((draft) => {
      const current = draft.bindings[sessionId]
      if (current === undefined) return
      const next: BindingEntry = {
        ...current,
        ...(patch.injectMemoryPrompt === undefined ? {} : { injectMemoryPrompt: patch.injectMemoryPrompt }),
        ...(patch.injectOverview === undefined ? {} : { injectOverview: patch.injectOverview }),
        updatedAt: nowIso(),
      }
      draft.bindings[sessionId] = next
      actual = next
    })
    if (actual === undefined) throw new Error('vicissitude-plume: session binding disappeared during switch update')
    return actual
  }

  /** Workspace default view without mutating anything. */
  async defaultForWorkspace(workspaceKey: string): Promise<string | null> {
    const state = await this.store.read()
    return state.defaults[workspaceKey]?.repoId ?? null
  }
}
