/**
 * Agent-scoped Wiki system prompt injection through DSH systemPrompt sections.
 * Each live Agent gets a memory-prompt section and a short-index overview
 * section, both reading per-Session effective-text caches recomputed only after
 * binding, switch, prompt, repository, commit, or Agent lifecycle changes.
 * @module @trisetide/vicissitude-plume/session/prompt-injection
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { RepoManager } from '../repo/manager.ts'
import { readWikiOverview } from '../wiki/overview.ts'
import type { SessionBindings } from './bindings.ts'

export const WIKI_PROMPT_SECTION_NAME = 'vicissitude-plume:wiki-memory'
export const WIKI_PROMPT_SECTION_ORDER = 400
export const WIKI_PROMPT_REPLACEMENT_NOTICE = 'The earlier Wiki memory instructions from the selected Wiki repository have changed or no longer apply.'
export const WIKI_PROMPT_RETIREMENT_NOTICE = 'The earlier Wiki memory instructions no longer apply.'
export const WIKI_OVERVIEW_SECTION_NAME = 'vicissitude-plume:wiki-overview'
export const WIKI_OVERVIEW_SECTION_ORDER = 410
export const WIKI_OVERVIEW_REPLACEMENT_NOTICE = 'The earlier Wiki short index overview from the selected Wiki repository has changed or no longer applies.'
export const WIKI_OVERVIEW_RETIREMENT_NOTICE = 'The earlier Wiki short index overview no longer applies.'

interface AgentRegistryLike { list(): Agent[] }
interface Registration {
  readonly agent: Agent
  readonly disposeMemory: () => void
  readonly disposeOverview: () => void
  memoryText: string
  overviewText: string
}
interface EffectiveTexts { readonly memory: string; readonly overview: string }
const EMPTY_TEXTS: EffectiveTexts = { memory: '', overview: '' }

/** Keeps the memory-prompt and overview sections of each live Agent aligned with Session state. */
export class WikiPromptInjector {
  private readonly agents = new Map<string, Agent>()
  private readonly registrations = new Map<string, Registration>()
  private readonly pending = new Map<string, Promise<void>>()
  private started = false
  private disposed = false

  constructor(
    private readonly ctx: Context,
    private readonly bindings: SessionBindings,
    private readonly manager: Pick<RepoManager, 'getRecord'>,
  ) {}

  private liveAgents(): Agent[] {
    const registry = this.ctx.get('agents') as AgentRegistryLike | undefined
    try { return registry?.list() ?? [] } catch { return [] }
  }

  private disposeRegistration(registration: Registration): void {
    for (const dispose of [registration.disposeMemory, registration.disposeOverview]) {
      try { dispose() } catch { /* agent scope already released */ }
    }
  }

  private ensureRegistration(agent: Agent): void {
    if (this.disposed) return
    const sessionId = agent.session.id
    const existing = this.registrations.get(sessionId)
    if (existing !== undefined) {
      if (existing.agent === agent) return
      // A replacement Agent needs its own scope-owned registrations.
      this.registrations.delete(sessionId)
      this.disposeRegistration(existing)
    }
    let disposeMemory: (() => void) | undefined
    try {
      disposeMemory = agent.ctx.systemPrompt.section({
        name: WIKI_PROMPT_SECTION_NAME,
        order: WIKI_PROMPT_SECTION_ORDER,
        text: () => this.registrations.get(sessionId)?.memoryText ?? '',
        interpolate: false,
        replacement: WIKI_PROMPT_REPLACEMENT_NOTICE,
        retirement: WIKI_PROMPT_RETIREMENT_NOTICE,
      })
      const disposeOverview = agent.ctx.systemPrompt.section({
        name: WIKI_OVERVIEW_SECTION_NAME,
        order: WIKI_OVERVIEW_SECTION_ORDER,
        text: () => this.registrations.get(sessionId)?.overviewText ?? '',
        interpolate: false,
        replacement: WIKI_OVERVIEW_REPLACEMENT_NOTICE,
        retirement: WIKI_OVERVIEW_RETIREMENT_NOTICE,
      })
      this.registrations.set(sessionId, { agent, disposeMemory, disposeOverview, memoryText: '', overviewText: '' })
    } catch {
      if (disposeMemory !== undefined) {
        try { disposeMemory() } catch { /* the Agent scope is already disposed */ }
      }
    }
  }

  private async effectiveTexts(sessionId: string, agent: Agent): Promise<EffectiveTexts> {
    const binding = await this.bindings.ensureBinding(sessionId, agent.session.header.cwd)
    if (binding.repoId === null) return EMPTY_TEXTS
    const record = await this.manager.getRecord(binding.repoId)
    if (record === undefined) return EMPTY_TEXTS
    const memory = binding.injectMemoryPrompt && record.prompt.text.trim() !== '' ? record.prompt.text : ''
    const overview = binding.injectOverview ? await readWikiOverview(record) : ''
    return { memory, overview }
  }

  private async attach(agent: Agent): Promise<void> {
    if (this.disposed) return
    const sessionId = agent.session.id
    this.agents.set(sessionId, agent)
    const previous = this.pending.get(sessionId) ?? Promise.resolve()
    const job = previous.then(async () => {
      if (this.disposed || this.agents.get(sessionId) !== agent) return
      this.ensureRegistration(agent)
      const texts = await this.effectiveTexts(sessionId, agent)
      if (this.disposed || this.agents.get(sessionId) !== agent) return
      const registration = this.registrations.get(sessionId)
      if (registration?.agent === agent) {
        registration.memoryText = texts.memory
        registration.overviewText = texts.overview
      }
    }).catch(() => undefined)
    this.pending.set(sessionId, job)
    await job
    if (this.pending.get(sessionId) === job) this.pending.delete(sessionId)
  }

  /** Install Agent listeners and register sections for Agents already alive. */
  async start(): Promise<void> {
    if (this.started || this.disposed) return
    this.started = true
    this.ctx.on('agent/created', ({ agent }) => { void this.attach(agent) })
    this.ctx.on('agent/disposed', ({ agent }) => { this.forget(agent.session.id) })
    await this.refreshAll()
  }

  /** Recompute every live Agent after a repository, prompt, branch, or commit change. */
  async refreshAll(): Promise<void> {
    if (this.disposed) return
    for (const agent of this.liveAgents()) await this.attach(agent)
  }

  /** Recompute one Session after its repository selection or injection switches changed. */
  async refreshSession(sessionId: string): Promise<void> {
    if (this.disposed) return
    const agent = this.liveAgents().find(candidate => candidate.session.id === sessionId) ?? this.agents.get(sessionId)
    if (agent === undefined) return
    await this.attach(agent)
  }

  /** Dispose one Agent's registrations and cached text. */
  forget(sessionId: string): void {
    this.agents.delete(sessionId)
    const registration = this.registrations.get(sessionId)
    this.registrations.delete(sessionId)
    if (registration === undefined) return
    this.disposeRegistration(registration)
  }

  /** Remove every Agent-owned section; later assemblies retire the sources normally. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const registration of this.registrations.values()) this.disposeRegistration(registration)
    this.registrations.clear()
    this.agents.clear()
    this.pending.clear()
  }
}
