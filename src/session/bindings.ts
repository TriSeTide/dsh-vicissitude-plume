/**
 * Per-session repository bindings and workspace defaults (including null).
 * New sessions inherit the workspace default; switching a session updates its
 * binding and the workspace default without touching any other session.
 * @module @trisetide/vicissitude-plume/session/bindings
 */

import type { StateStore } from '../state.ts'
import { nowIso } from '../state.ts'
import type { SessionLocator } from './locator.ts'

export class SessionBindings {
  constructor(private readonly store: StateStore, private readonly locator: SessionLocator) {}

  private readonly loadedAt = Date.now()

  /**
   * Ensure a binding exists for a session. A missing binding inherits the
   * workspace default ONLY for sessions created after this plugin instance
   * loaded; pre-existing sessions without a binding record become null and are
   * never affected by another session's later workspace-default change.
   */
  async ensure(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null> {
    const before = await this.store.read()
    const existing = before.bindings[sessionId]
    if (existing !== undefined) return existing.repoId
    const createdAt = await this.locator.createdAtFor(sessionId)
    const isNew = createdAt === undefined ? false : createdAt >= this.loadedAt
    let initial: string | null = null
    if (isNew) {
      const workspaceKey = await this.locator.workspaceKeyFor(sessionId, cwdHint, signal)
      initial = before.defaults[workspaceKey]?.repoId ?? null
    }
    let actual = initial
    await this.store.mutate((draft) => {
      const current = draft.bindings[sessionId]
      if (current !== undefined) { actual = current.repoId; return }
      draft.bindings[sessionId] = { repoId: initial, updatedAt: nowIso() }
    })
    return actual
  }
  /** Current binding repoId (ensuring inheritance first). */
  async repoFor(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null> {
    return await this.ensure(sessionId, cwdHint, signal)
  }

  /** Change one session's selection and the workspace default, including null. */
  async setSessionRepo(sessionId: string, repoId: string | null, cwdHint?: string, signal?: AbortSignal): Promise<{ repoId: string | null; workspaceKey: string }> {
    const workspaceKey = await this.locator.workspaceKeyFor(sessionId, cwdHint, signal)
    await this.store.mutate((draft) => {
      const now = nowIso()
      draft.bindings[sessionId] = { repoId, updatedAt: now }
      draft.defaults[workspaceKey] = { repoId, updatedAt: now }
    })
    return { repoId, workspaceKey }
  }

  /** Workspace default view without mutating anything. */
  async defaultForWorkspace(workspaceKey: string): Promise<string | null> {
    const state = await this.store.read()
    return state.defaults[workspaceKey]?.repoId ?? null
  }
}