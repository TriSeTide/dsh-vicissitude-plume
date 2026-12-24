/**
 * Agent-scoped Wiki memory prompt injection through DSH systemPrompt sections.
 * One section is registered on each live Agent's context. Its callback reads
 * a per-Session effective-text cache recomputed only after binding, prompt,
 * repository, or Agent lifecycle changes; prompt assembly stays synchronous.
 * @module @trisetide/vicissitude-plume/session/prompt-injection
 */
export const WIKI_PROMPT_SECTION_NAME = 'vicissitude-plume:wiki-memory';
export const WIKI_PROMPT_SECTION_ORDER = 400;
export const WIKI_PROMPT_REPLACEMENT_NOTICE = 'The earlier Wiki memory instructions from the selected Wiki repository have changed or no longer apply.';
export const WIKI_PROMPT_RETIREMENT_NOTICE = 'The earlier Wiki memory instructions no longer apply.';
/** Keeps one systemPrompt section per live Agent aligned with the selected repository's prompt. */
export class WikiPromptInjector {
    ctx;
    bindings;
    manager;
    agents = new Map();
    registrations = new Map();
    pending = new Map();
    started = false;
    disposed = false;
    constructor(ctx, bindings, manager) {
        this.ctx = ctx;
        this.bindings = bindings;
        this.manager = manager;
    }
    liveAgents() {
        const registry = this.ctx.get('agents');
        try {
            return registry?.list() ?? [];
        }
        catch {
            return [];
        }
    }
    ensureRegistration(agent) {
        if (this.disposed)
            return;
        const sessionId = agent.session.id;
        const existing = this.registrations.get(sessionId);
        if (existing !== undefined) {
            if (existing.agent === agent)
                return;
            // A replacement Agent needs its own scope-owned registration.
            this.registrations.delete(sessionId);
            try {
                existing.dispose();
            }
            catch { /* old agent scope already released */ }
        }
        try {
            const dispose = agent.ctx.systemPrompt.section({
                name: WIKI_PROMPT_SECTION_NAME,
                order: WIKI_PROMPT_SECTION_ORDER,
                text: () => this.registrations.get(sessionId)?.text ?? '',
                interpolate: false,
                replacement: WIKI_PROMPT_REPLACEMENT_NOTICE,
                retirement: WIKI_PROMPT_RETIREMENT_NOTICE,
            });
            this.registrations.set(sessionId, { agent, dispose, text: '' });
        }
        catch { /* the Agent scope is unavailable or already disposed */ }
    }
    async effectiveText(sessionId, agent) {
        const repoId = await this.bindings.ensure(sessionId, agent.session.header.cwd);
        if (repoId === null)
            return '';
        const record = await this.manager.getRecord(repoId);
        if (record === undefined || !record.prompt.enabled)
            return '';
        return record.prompt.text.trim() === '' ? '' : record.prompt.text;
    }
    async attach(agent) {
        if (this.disposed)
            return;
        const sessionId = agent.session.id;
        this.agents.set(sessionId, agent);
        const previous = this.pending.get(sessionId) ?? Promise.resolve();
        const job = previous.then(async () => {
            if (this.disposed || this.agents.get(sessionId) !== agent)
                return;
            this.ensureRegistration(agent);
            const text = await this.effectiveText(sessionId, agent);
            if (this.disposed || this.agents.get(sessionId) !== agent)
                return;
            const registration = this.registrations.get(sessionId);
            if (registration?.agent === agent)
                registration.text = text;
        }).catch(() => undefined);
        this.pending.set(sessionId, job);
        await job;
        if (this.pending.get(sessionId) === job)
            this.pending.delete(sessionId);
    }
    /** Install Agent listeners and register sections for Agents already alive. */
    async start() {
        if (this.started || this.disposed)
            return;
        this.started = true;
        this.ctx.on('agent/created', ({ agent }) => { void this.attach(agent); });
        this.ctx.on('agent/disposed', ({ agent }) => { this.forget(agent.session.id); });
        await this.refreshAll();
    }
    /** Recompute every live Agent after a repository or prompt configuration change. */
    async refreshAll() {
        if (this.disposed)
            return;
        for (const agent of this.liveAgents())
            await this.attach(agent);
    }
    /** Recompute one Session after its repository selection changed. */
    async refreshSession(sessionId) {
        if (this.disposed)
            return;
        const agent = this.liveAgents().find(candidate => candidate.session.id === sessionId) ?? this.agents.get(sessionId);
        if (agent === undefined)
            return;
        await this.attach(agent);
    }
    /** Dispose one Agent's registration and cached text. */
    forget(sessionId) {
        this.agents.delete(sessionId);
        const registration = this.registrations.get(sessionId);
        this.registrations.delete(sessionId);
        if (registration === undefined)
            return;
        try {
            registration.dispose();
        }
        catch { /* agent scope already released */ }
    }
    /** Remove every Agent-owned section; later assemblies retire the source normally. */
    dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        for (const registration of this.registrations.values()) {
            try {
                registration.dispose();
            }
            catch { /* agent scope already released */ }
        }
        this.registrations.clear();
        this.agents.clear();
        this.pending.clear();
    }
}
//# sourceMappingURL=prompt-injection.js.map