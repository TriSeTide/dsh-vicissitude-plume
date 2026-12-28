/**
 * Resolve a Session's working directory and its DSH workspace identity.
 * Uses the workspace registry when available; falls back to a normalized
 * canonical path only when no workspace identity can be recognized.
 * @module @trisetide/vicissitude-plume/session/locator
 */

import { realpath } from 'node:fs/promises'
import { resolve as resolvePath } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'

export interface AgentLike {
  readonly session: {
    readonly id: string
    readonly header: SessionHeaderLike
  }
}

/** Header fields consulted for workspace identity and subagent lineage. */
export interface SessionHeaderLike {
  readonly cwd?: string
  readonly createdAt?: number
  readonly parentSession?: string
  readonly origin?: string
}

interface AgentRegistryLike { list(): AgentLike[] }
interface SessionLike { readonly id: string; readonly header: SessionHeaderLike & { readonly id?: string } }
interface SessionStoreLike { get(id: string): SessionLike | undefined }
interface SessionQueryLike {
  listSessions(signal?: AbortSignal): Promise<readonly { readonly header: SessionHeaderLike & { readonly id: string } }[]>
}
interface SessionControllerLike {
  list?(request: object, signal: AbortSignal): Promise<{ readonly items: readonly { readonly sessionId: string; readonly cwd?: string }[] }>
}
interface WorkspaceLike { readonly id: string; readonly defaultEnvironmentId: string; readonly sessionIds: readonly string[] }
interface WorkspaceEnvironmentsLike { mainDirectory(id: string): string }
interface WorkspaceRegistryLike { list(): WorkspaceLike[]; readonly environents: WorkspaceEnvironmentsLike }

/** Normalize a path for workspace-key comparison. */
export async function normalizeWorkspacePath(path: string): Promise<string> {
  let canonical = resolvePath(path)
  try { canonical = await realpath(canonical) } catch { /* path may not exist yet */ }
  canonical = canonical.replace(/\\/g, '/')
  if (canonical.length > 1 && canonical.endsWith('/')) canonical = canonical.slice(0, -1)
  if (process.platform === 'win32') canonical = canonical.toLowerCase()
  return canonical
}

/** Session → cwd and workspace-key resolver over optional DSH services. */
export class SessionLocator {
  constructor(private readonly ctx: Context) {}

  private agents(): AgentLike[] {
    const registry = this.ctx.get('agents') as AgentRegistryLike | undefined
    try { return registry?.list() ?? [] } catch { return [] }
  }

  /** Best-effort Session header lookup: live Agent, session store, then session query. */
  async headerFor(sessionId: string, signal?: AbortSignal): Promise<SessionHeaderLike | undefined> {
    const live = this.agents().find(agent => agent.session.id === sessionId)
    if (live !== undefined) return live.session.header
    const store = this.ctx.get('sessions') as SessionStoreLike | undefined
    try {
      const session = store?.get(sessionId)
      if (session !== undefined) return session.header
    } catch { /* optional */ }
    const query = this.ctx.get('sessionQuery') as SessionQueryLike | undefined
    if (query !== undefined) {
      try {
        const records = await query.listSessions(signal)
        const found = records.find(record => record.header.id === sessionId)
        if (found !== undefined) return found.header
      } catch { /* optional */ }
    }
    return undefined
  }

  /** Best-effort cwd lookup across live agents, the session store, and queries. */
  async cwdFor(sessionId: string, signal?: AbortSignal): Promise<string | undefined> {
    const live = this.agents().find(agent => agent.session.id === sessionId)
    if (live?.session.header.cwd !== undefined) return live.session.header.cwd
    const store = this.ctx.get('sessions') as SessionStoreLike | undefined
    try {
      const session = store?.get(sessionId)
      if (session?.header.cwd !== undefined) return session.header.cwd
    } catch { /* optional */ }
    const query = this.ctx.get('sessionQuery') as SessionQueryLike | undefined
    if (query !== undefined) {
      try {
        const records = await query.listSessions(signal)
        const found = records.find(record => record.header.id === sessionId)
        if (found?.header.cwd !== undefined) return found.header.cwd
      } catch { /* optional */ }
    }
    const controller = this.ctx.get('sessionController') as SessionControllerLike | undefined
    if (controller?.list !== undefined) {
      try {
        const items = (await controller.list({}, signal ?? new AbortController().signal)).items
        const found = items.find(item => item.sessionId === sessionId)
        if (found?.cwd !== undefined) return found.cwd
      } catch { /* optional */ }
    }
    return undefined
  }

  /** Best-effort session creation timestamp (epoch ms) used to distinguish new vs pre-existing sessions. */
  async createdAtFor(sessionId: string): Promise<number | undefined> {
    return (await this.headerFor(sessionId))?.createdAt
  }

  /** Stable workspace key: workspace:<id> when recognized, else canonical path. */
  async workspaceKeyFor(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string> {
    const registry = this.ctx.get('workspaceRegistry') as WorkspaceRegistryLike | undefined
    let workspaces: WorkspaceLike[] = []
    try { workspaces = registry?.list() ?? [] } catch { workspaces = [] }
    const byMembership = workspaces.find(workspace => workspace.sessionIds.includes(sessionId))
    if (byMembership !== undefined) return `workspace:${byMembership.id}`
    const cwd = cwdHint ?? await this.cwdFor(sessionId, signal)
    if (cwd === undefined || cwd.trim() === '') return `session:${sessionId}`
    const normalized = await normalizeWorkspacePath(cwd)
    for (const workspace of workspaces) {
      let directory: string
      try { directory = registry!.environents.mainDirectory(workspace.defaultEnvironmentId) } catch { continue }
      const workspacePath = await normalizeWorkspacePath(directory)
      if (workspacePath === normalized) return `workspace:${workspace.id}`
    }
    return `path:${normalized}`
  }
}
