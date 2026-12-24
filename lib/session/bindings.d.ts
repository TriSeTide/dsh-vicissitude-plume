/**
 * Per-session repository bindings, injection switches, and workspace defaults.
 * New sessions inherit only the workspace default repoId; injection switches
 * always start true and stay session-scoped. Switching a session updates its
 * binding and the workspace default without touching any other session.
 * @module @trisetide/vicissitude-plume/session/bindings
 */
import type { StateStore } from '../state.ts';
import type { BindingEntry, SessionInjectionPatch } from '../types.ts';
import type { SessionLocator } from './locator.ts';
export declare class SessionBindings {
    private readonly store;
    private readonly locator;
    constructor(store: StateStore, locator: SessionLocator);
    private readonly loadedAt;
    /**
     * Ensure a binding exists for a session. A missing binding inherits the
     * workspace default repoId ONLY for sessions created after this plugin instance
     * loaded; pre-existing sessions without a record become null. Injection
     * switches always start true and are never inherited from another session.
     */
    ensureBinding(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<BindingEntry>;
    /** Ensure a binding and return its repoId (tool gate and callers that only need selection). */
    ensure(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null>;
    /** Current binding repoId (ensuring inheritance first). */
    repoFor(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null>;
    /** Change one session's selection and workspace default, including null; keep session switches. */
    setSessionRepo(sessionId: string, repoId: string | null, cwdHint?: string, signal?: AbortSignal): Promise<{
        repoId: string | null;
        workspaceKey: string;
    }>;
    /** Change one session's injection switches without touching its repo or workspace defaults. */
    setSessionInjections(sessionId: string, patch: SessionInjectionPatch, cwdHint?: string, signal?: AbortSignal): Promise<BindingEntry>;
    /** Workspace default view without mutating anything. */
    defaultForWorkspace(workspaceKey: string): Promise<string | null>;
}
//# sourceMappingURL=bindings.d.ts.map