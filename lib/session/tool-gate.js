/**
 * Per-Agent availability gate for the five ordinary global Wiki tools.
 * It installs a standard session-scoped tools.restrict({deny}) only while the
 * session has no repository selected; selecting one releases it. It never
 * registers tools into an agent scope and never touches other plugins' masks.
 * It also pins the selected repository at agent/pre-step so a change applies
 * from the next model step and never switches mid-step.
 * @module @trisetide/vicissitude-plume/session/tool-gate
 */
import { WIKI_TOOL_NAMES } from "../types.js";
export class ToolGate {
    ctx;
    bindings;
    restrictions = new Map();
    pins = new Map();
    pending = new Map();
    constructor(ctx, bindings) {
        this.ctx = ctx;
        this.bindings = bindings;
    }
    agents() {
        const registry = this.ctx.get('agents');
        try {
            return (registry?.list() ?? []);
        }
        catch {
            return [];
        }
    }
    applyRestriction(agent, repoId) {
        const sessionId = agent.session.id;
        const current = this.restrictions.get(sessionId);
        if (repoId === null) {
            if (current !== undefined)
                return;
            try {
                const release = agent.ctx.tools.restrict({ deny: [...WIKI_TOOL_NAMES] });
                this.restrictions.set(sessionId, release);
            }
            catch { /* the next reconcile retries */ }
        }
        else if (current !== undefined) {
            current();
            this.restrictions.delete(sessionId);
        }
    }
    /** Resolve the binding and align the session-scoped restriction. */
    async reconcileAgent(agent) {
        const sessionId = agent.session.id;
        const previous = this.pending.get(sessionId) ?? Promise.resolve();
        const job = previous.then(async () => {
            const repoId = await this.bindings.ensure(sessionId, agent.session.header.cwd);
            this.applyRestriction(agent, repoId);
        }).catch(() => undefined);
        this.pending.set(sessionId, job);
        await job;
        if (this.pending.get(sessionId) === job)
            this.pending.delete(sessionId);
    }
    /** Align a session's gate after a UI selection change. */
    async reconcileSession(sessionId) {
        const agent = this.agents().find(candidate => candidate.session.id === sessionId);
        if (agent === undefined)
            return;
        await this.reconcileAgent(agent);
    }
    /**
     * Align every live Agent's gate. Used after a Session selection change so
     * subagents whose effective binding follows that Session are updated too.
     */
    async reconcileAll() {
        for (const agent of this.agents())
            await this.reconcileAgent(agent);
    }
    /** Release all restrictions owned for a disposed agent. */
    forgetAgent(sessionId) {
        const release = this.restrictions.get(sessionId);
        if (release !== undefined)
            release();
        this.restrictions.delete(sessionId);
        this.pins.delete(sessionId);
    }
    /** Capture the repository selection at the start of a model step. */
    async pinStep(sessionId, turn, step, cwd) {
        try {
            const repoId = await this.bindings.ensure(sessionId, cwd);
            this.pins.set(sessionId, { turn, step, repoId });
        }
        catch { /* step proceeds; tools resolve their own errors */ }
    }
    /** Repo chosen for this tool call (pinned at step start when available). */
    async repoForCall(sessionId, hasToolStep, cwd) {
        if (hasToolStep) {
            const pin = this.pins.get(sessionId);
            if (pin !== undefined)
                return pin.repoId;
        }
        return await this.bindings.ensure(sessionId, cwd);
    }
    /** Install listeners, handle existing agents, and dispose everything on unload. */
    async start() {
        this.ctx.on('agent/created', async ({ agent }) => {
            await this.reconcileAgent(agent);
        });
        this.ctx.on('agent/disposed', ({ agent }) => {
            this.forgetAgent(agent.session.id);
        });
        this.ctx.on('agent/pre-step', async (payload, next) => {
            await this.pinStep(payload.agent.session.id, payload.turn, payload.step, payload.agent.session.header.cwd);
            return await next();
        });
        for (const agent of this.agents())
            await this.reconcileAgent(agent);
    }
    /** Lift every installed restriction. */
    dispose() {
        for (const release of this.restrictions.values()) {
            try {
                release();
            }
            catch { /* already torn down */ }
        }
        this.restrictions.clear();
        this.pins.clear();
    }
}
//# sourceMappingURL=tool-gate.js.map