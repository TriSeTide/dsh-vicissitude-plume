/**
 * Per-session repository bindings, injection switches, and workspace defaults.
 * New sessions inherit only the workspace default repoId; injection switches
 * always start true and stay session-scoped. Switching a session updates its
 * binding and the workspace default without touching any other session.
 * @module @trisetide/vicissitude-plume/session/bindings
 */
import { nowIso } from "../state.js";
export class SessionBindings {
    store;
    locator;
    constructor(store, locator) {
        this.store = store;
        this.locator = locator;
    }
    loadedAt = Date.now();
    /**
     * Ensure a binding exists for a session. A missing binding inherits the
     * workspace default repoId ONLY for sessions created after this plugin instance
     * loaded; pre-existing sessions without a record become null. Injection
     * switches always start true and are never inherited from another session.
     */
    async ensureBinding(sessionId, cwdHint, signal) {
        const before = await this.store.read();
        const existing = before.bindings[sessionId];
        if (existing !== undefined)
            return existing;
        const createdAt = await this.locator.createdAtFor(sessionId);
        const isNew = createdAt === undefined ? false : createdAt >= this.loadedAt;
        let initial = null;
        if (isNew) {
            const workspaceKey = await this.locator.workspaceKeyFor(sessionId, cwdHint, signal);
            initial = before.defaults[workspaceKey]?.repoId ?? null;
        }
        let actual = { repoId: initial, injectMemoryPrompt: true, injectOverview: true, updatedAt: nowIso() };
        await this.store.mutate((draft) => {
            const current = draft.bindings[sessionId];
            if (current !== undefined) {
                actual = current;
                return;
            }
            const entry = { repoId: initial, injectMemoryPrompt: true, injectOverview: true, updatedAt: nowIso() };
            draft.bindings[sessionId] = entry;
            actual = entry;
        });
        return actual;
    }
    /** Ensure a binding and return its repoId (tool gate and callers that only need selection). */
    async ensure(sessionId, cwdHint, signal) {
        return (await this.ensureBinding(sessionId, cwdHint, signal)).repoId;
    }
    /** Current binding repoId (ensuring inheritance first). */
    async repoFor(sessionId, cwdHint, signal) {
        return await this.ensure(sessionId, cwdHint, signal);
    }
    /** Change one session's selection and workspace default, including null; keep session switches. */
    async setSessionRepo(sessionId, repoId, cwdHint, signal) {
        const workspaceKey = await this.locator.workspaceKeyFor(sessionId, cwdHint, signal);
        await this.store.mutate((draft) => {
            const now = nowIso();
            const current = draft.bindings[sessionId];
            draft.bindings[sessionId] = {
                repoId,
                injectMemoryPrompt: current?.injectMemoryPrompt ?? true,
                injectOverview: current?.injectOverview ?? true,
                updatedAt: now,
            };
            draft.defaults[workspaceKey] = { repoId, updatedAt: now };
        });
        return { repoId, workspaceKey };
    }
    /** Change one session's injection switches without touching its repo or workspace defaults. */
    async setSessionInjections(sessionId, patch, cwdHint, signal) {
        await this.ensureBinding(sessionId, cwdHint, signal);
        let actual;
        await this.store.mutate((draft) => {
            const current = draft.bindings[sessionId];
            if (current === undefined)
                return;
            const next = {
                ...current,
                ...(patch.injectMemoryPrompt === undefined ? {} : { injectMemoryPrompt: patch.injectMemoryPrompt }),
                ...(patch.injectOverview === undefined ? {} : { injectOverview: patch.injectOverview }),
                updatedAt: nowIso(),
            };
            draft.bindings[sessionId] = next;
            actual = next;
        });
        if (actual === undefined)
            throw new Error('vicissitude-plume: session binding disappeared during switch update');
        return actual;
    }
    /** Workspace default view without mutating anything. */
    async defaultForWorkspace(workspaceKey) {
        const state = await this.store.read();
        return state.defaults[workspaceKey]?.repoId ?? null;
    }
}
//# sourceMappingURL=bindings.js.map