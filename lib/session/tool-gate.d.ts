/**
 * Per-Agent availability gate for the five ordinary global Wiki tools.
 * It installs a standard session-scoped tools.restrict({deny}) only while the
 * session has no repository selected; selecting one releases it. It never
 * registers tools into an agent scope and never touches other plugins' masks.
 * It also pins the selected repository at agent/pre-step so a change applies
 * from the next model step and never switches mid-step.
 * @module @trisetide/vicissitude-plume/session/tool-gate
 */
import type { Context } from '@deepseek-ai/cordis';
import type { SessionBindings } from './bindings.ts';
import type { AgentLike } from './locator.ts';
interface ScopedAgent extends AgentLike {
    readonly ctx: {
        readonly tools: {
            restrict(filter: {
                deny: string[];
            }): () => void;
        };
    };
}
export interface StepPin {
    readonly turn: number;
    readonly step: number;
    readonly repoId: string | null;
}
export declare class ToolGate {
    private readonly ctx;
    private readonly bindings;
    private readonly restrictions;
    private readonly pins;
    private readonly pending;
    constructor(ctx: Context, bindings: SessionBindings);
    private agents;
    private applyRestriction;
    /** Resolve the binding and align the session-scoped restriction. */
    reconcileAgent(agent: ScopedAgent): Promise<void>;
    /** Align a session's gate after a UI selection change. */
    reconcileSession(sessionId: string): Promise<void>;
    /**
     * Align every live Agent's gate. Used after a Session selection change so
     * subagents whose effective binding follows that Session are updated too.
     */
    reconcileAll(): Promise<void>;
    /** Release all restrictions owned for a disposed agent. */
    forgetAgent(sessionId: string): void;
    /** Capture the repository selection at the start of a model step. */
    pinStep(sessionId: string, turn: number, step: number, cwd?: string): Promise<void>;
    /** Repo chosen for this tool call (pinned at step start when available). */
    repoForCall(sessionId: string, hasToolStep: boolean, cwd?: string): Promise<string | null>;
    /** Install listeners, handle existing agents, and dispose everything on unload. */
    start(): Promise<void>;
    /** Lift every installed restriction. */
    dispose(): void;
}
export {};
//# sourceMappingURL=tool-gate.d.ts.map