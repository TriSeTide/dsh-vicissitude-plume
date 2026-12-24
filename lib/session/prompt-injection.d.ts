/**
 * Agent-scoped Wiki memory prompt injection through DSH systemPrompt sections.
 * One section is registered on each live Agent's context. Its callback reads
 * a per-Session effective-text cache recomputed only after binding, prompt,
 * repository, or Agent lifecycle changes; prompt assembly stays synchronous.
 * @module @trisetide/vicissitude-plume/session/prompt-injection
 */
import type { Context } from '@deepseek-ai/cordis';
import type { RepoManager } from '../repo/manager.ts';
import type { SessionBindings } from './bindings.ts';
export declare const WIKI_PROMPT_SECTION_NAME = "vicissitude-plume:wiki-memory";
export declare const WIKI_PROMPT_SECTION_ORDER = 400;
export declare const WIKI_PROMPT_REPLACEMENT_NOTICE = "The earlier Wiki memory instructions from the selected Wiki repository have changed or no longer apply.";
export declare const WIKI_PROMPT_RETIREMENT_NOTICE = "The earlier Wiki memory instructions no longer apply.";
/** Keeps one systemPrompt section per live Agent aligned with the selected repository's prompt. */
export declare class WikiPromptInjector {
    private readonly ctx;
    private readonly bindings;
    private readonly manager;
    private readonly agents;
    private readonly registrations;
    private readonly pending;
    private started;
    private disposed;
    constructor(ctx: Context, bindings: SessionBindings, manager: Pick<RepoManager, 'getRecord'>);
    private liveAgents;
    private ensureRegistration;
    private effectiveText;
    private attach;
    /** Install Agent listeners and register sections for Agents already alive. */
    start(): Promise<void>;
    /** Recompute every live Agent after a repository or prompt configuration change. */
    refreshAll(): Promise<void>;
    /** Recompute one Session after its repository selection changed. */
    refreshSession(sessionId: string): Promise<void>;
    /** Dispose one Agent's registration and cached text. */
    forget(sessionId: string): void;
    /** Remove every Agent-owned section; later assemblies retire the source normally. */
    dispose(): void;
}
//# sourceMappingURL=prompt-injection.d.ts.map