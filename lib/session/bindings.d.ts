/**
 * Per-session repository bindings, injection switches, and workspace defaults.
 * New sessions inherit only the workspace default repoId; injection switches
 * always start true and stay session-scoped. Switching a session updates its
 * binding and the workspace default without touching any unrelated session.
 * A subagent session (header.origin === 'subagent') shares the effective
 * binding of its top-level ancestor: selecting a repository or switching
 * injection on a session therefore applies to that session and all of its
 * subagents; selecting no repository hides Wiki from the whole subtree.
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
     * Resolve the Session that owns the effective Wiki binding. Ordinary
     * Sessions own their binding; subagent Sessions follow parentSession up the
     * lineage (including nested subagents) to the top-level owner. Other origins
     * such as ordinary forks or side conversations are not subagents and keep
     * their own binding.
     */
    private effectiveSession;
    /**
     * Ensure a binding exists for the owning session. A missing binding inherits the
     * workspace default repoId ONLY for sessions created after this plugin instance
     * loaded; pre-existing sessions without a record become null. Injection
     * switches always start true and are never inherited from another session.
     */
    private ensureOwnBinding;
    /**
     * Effective binding for a Session: subagents use their top-level ancestor's
     * binding (live, so parent switches apply to the whole subtree), ordinary
     * Sessions use their own persisted binding.
     */
    ensureBinding(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<BindingEntry>;
    /** Ensure a binding and return its repoId (tool gate and callers that only need selection). */
    ensure(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null>;
    /** Current binding repoId (ensuring inheritance first). */
    repoFor(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string | null>;
    /** Change the effective owner Session's selection and workspace default, including null; keep session switches. For a subagent this changes its whole session tree's owner. */
    setSessionRepo(sessionId: string, repoId: string | null, cwdHint?: string, signal?: AbortSignal): Promise<{
        repoId: string | null;
        workspaceKey: string;
    }>;
    /** Change the effective owner Session's injection switches without touching its repo or workspace defaults. */
    setSessionInjections(sessionId: string, patch: SessionInjectionPatch, cwdHint?: string, signal?: AbortSignal): Promise<BindingEntry>;
    /** Workspace default view without mutating anything. */
    defaultForWorkspace(workspaceKey: string): Promise<string | null>;
}
//# sourceMappingURL=bindings.d.ts.map