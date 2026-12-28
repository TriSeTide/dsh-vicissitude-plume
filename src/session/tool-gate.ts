/**
 * Per-Agent availability gate for the five ordinary global Wiki tools.
 * It installs a standard session-scoped tools.restrict({deny}) only while the
 * session has no repository selected; selecting one releases it. It never
 * registers tools into an agent scope and never touches other plugins' masks.
 * It also pins the selected repository at agent/pre-step so a change applies
 * from the next model step and never switches mid-step.
 * @module @trisetide/vicissitude-plume/session/tool-gate
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-session'
import { WIKI_TOOL_NAMES } from '../types.ts'
import type { SessionBindings } from './bindings.ts'
import type { AgentLike } from './locator.ts'

interface AgentRegistryLike { list(): AgentLike[] }
interface ScopedAgent extends AgentLike {
  readonly ctx: {
    readonly tools: { restrict(filter: { deny: string[] }): () => void }
  }
}

export interface StepPin {
  readonly turn: number
  readonly step: number
  readonly repoId: string | null
}

export class ToolGate {
  private readonly restrictions = new Map<string, () => void>()
  private readonly pins = new Map<string, StepPin>()
  private readonly pending = new Map<string, Promise<void>>()

  constructor(private readonly ctx: Context, private readonly bindings: SessionBindings) {}

  private agents(): ScopedAgent[] {
    const registry = this.ctx.get('agents') as AgentRegistryLike | undefined
    try { return (registry?.list() ?? []) as ScopedAgent[] } catch { return [] }
  }

  private applyRestriction(agent: ScopedAgent, repoId: string | null): void {
    const sessionId = agent.session.id
    const current = this.restrictions.get(sessionId)
    if (repoId === null) {
      if (current !== undefined) return
      try {
        const release = agent.ctx.tools.restrict({ deny: [...WIKI_TOOL_NAMES] })
        this.restrictions.set(sessionId, release)
      } catch { /* the next reconcile retries */ }
    } else if (current !== undefined) {
      current()
      this.restrictions.delete(sessionId)
    }
  }

  /** Resolve the binding and align the session-scoped restriction. */
  async reconcileAgent(agent: ScopedAgent): Promise<void> {
    const sessionId = agent.session.id
    const previous = this.pending.get(sessionId) ?? Promise.resolve()
    const job = previous.then(async () => {
      const repoId = await this.bindings.ensure(sessionId, agent.session.header.cwd)
      this.applyRestriction(agent, repoId)
    }).catch(() => undefined)
    this.pending.set(sessionId, job)
    await job
    if (this.pending.get(sessionId) === job) this.pending.delete(sessionId)
  }

  /** Align a session's gate after a UI selection change. */
  async reconcileSession(sessionId: string): Promise<void> {
    const agent = this.agents().find(candidate => candidate.session.id === sessionId)
    if (agent === undefined) return
    await this.reconcileAgent(agent)
  }

  /**
   * Align every live Agent's gate. Used after a Session selection change so
   * subagents whose effective binding follows that Session are updated too.
   */
  async reconcileAll(): Promise<void> {
    for (const agent of this.agents()) await this.reconcileAgent(agent)
  }

  /** Release all restrictions owned for a disposed agent. */
  forgetAgent(sessionId: string): void {
    const release = this.restrictions.get(sessionId)
    if (release !== undefined) release()
    this.restrictions.delete(sessionId)
    this.pins.delete(sessionId)
  }

  /** Capture the repository selection at the start of a model step. */
  async pinStep(sessionId: string, turn: number, step: number, cwd?: string): Promise<void> {
    try {
      const repoId = await this.bindings.ensure(sessionId, cwd)
      this.pins.set(sessionId, { turn, step, repoId })
    } catch { /* step proceeds; tools resolve their own errors */ }
  }

  /** Repo chosen for this tool call (pinned at step start when available). */
  async repoForCall(sessionId: string, hasToolStep: boolean, cwd?: string): Promise<string | null> {
    if (hasToolStep) {
      const pin = this.pins.get(sessionId)
      if (pin !== undefined) return pin.repoId
    }
    return await this.bindings.ensure(sessionId, cwd)
  }

  /** Install listeners, handle existing agents, and dispose everything on unload. */
  async start(): Promise<void> {
    this.ctx.on('agent/created', async ({ agent }) => {
      await this.reconcileAgent(agent as unknown as ScopedAgent)
    })
    this.ctx.on('agent/disposed', ({ agent }) => {
      this.forgetAgent(agent.session.id)
    })
    this.ctx.on('agent/pre-step', async (payload, next) => {
      await this.pinStep(payload.agent.session.id, payload.turn, payload.step, payload.agent.session.header.cwd)
      return await next()
    })
    for (const agent of this.agents()) await this.reconcileAgent(agent)
  }

  /** Lift every installed restriction. */
  dispose(): void {
    for (const release of this.restrictions.values()) {
      try { release() } catch { /* already torn down */ }
    }
    this.restrictions.clear()
    this.pins.clear()
  }
}
