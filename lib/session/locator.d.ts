/**
 * Resolve a Session's working directory and its DSH workspace identity.
 * Uses the workspace registry when available; falls back to a normalized
 * canonical path only when no workspace identity can be recognized.
 * @module @trisetide/vicissitude-plume/session/locator
 */
import type { Context } from '@deepseek-ai/cordis';
export interface AgentLike {
    readonly session: {
        readonly id: string;
        readonly header: {
            readonly cwd?: string;
        };
    };
}
/** Normalize a path for workspace-key comparison. */
export declare function normalizeWorkspacePath(path: string): Promise<string>;
/** Session → cwd and workspace-key resolver over optional DSH services. */
export declare class SessionLocator {
    private readonly ctx;
    constructor(ctx: Context);
    private agents;
    /** Best-effort cwd lookup across live agents, the session store, and queries. */
    cwdFor(sessionId: string, signal?: AbortSignal): Promise<string | undefined>;
    /** Best-effort session creation timestamp (epoch ms) used to distinguish new vs pre-existing sessions. */
    createdAtFor(sessionId: string): Promise<number | undefined>;
    /** Stable workspace key: workspace:<id> when recognized, else canonical path. */
    workspaceKeyFor(sessionId: string, cwdHint?: string, signal?: AbortSignal): Promise<string>;
}
//# sourceMappingURL=locator.d.ts.map