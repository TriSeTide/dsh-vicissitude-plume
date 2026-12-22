/**
 * Per-session repository bindings and workspace defaults (including null).
 * New sessions inherit the workspace default; switching a session updates its
 * binding and the workspace default without touching any other session.
 * @module @trisetide/vicissitude-plume/session/bindings
 */
import type { StateStore } from '../state.ts';
import type { SessionLocator } from './locator.ts';
export declare class SessionBindings {
    private readonly store;
    private readonly locator;
    constructor(store: StateStore, locator: SessionLocator);
    private readonly loadedAt;
    /**
     * Ensure a binding exists for a session. A missing binding inherits the
     * workspace default ONLY for sessions created after this plugin instance
     * loaded; pre-existing sessions without a binding record become null and are
     * never affected by another session's later workspace-default change.
     */
    ensure(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null>;
    /** Current binding repoId (ensuring inheritance first). */
    repoFor(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null>;
    /** Change one session's selection and the workspace default, including null. */
    setSessionRepo(sessionId: string, repoId: string | null, cwdHint?: string, signal?: AbortSignal): Promise<{
        repoId: string | null;
        workspaceKey: string;
    }>;
    /** Workspace default view without mutating anything. */
    defaultForWorkspace(workspaceKey: string): Promise<string | null>;
}
//# sourceMappingURL=bindings.d.ts.map