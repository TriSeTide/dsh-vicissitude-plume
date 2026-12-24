/**
 * Agent-scoped Wiki system prompt injection through DSH systemPrompt sections.
 * Each live Agent gets a memory-prompt section and a short-index overview
 * section, both reading per-Session effective-text caches recomputed only after
 * binding, switch, prompt, repository, commit, or Agent lifecycle changes.
 * @module @trisetide/vicissitude-plume/session/prompt-injection
 */
import type { Context } from '@deepseek-ai/cordis';
import type { RepoManager } from '../repo/manager.ts';
import type { SessionBindings } from './bindings.ts';
export declare const WIKI_PROMPT_SECTION_NAME = "vicissitude-plume:wiki-memory";
export declare const WIKI_PROMPT_SECTION_ORDER = 400;
export declare const WIKI_PROMPT_REPLACEMENT_NOTICE = "The earlier Wiki memory instructions from the selected Wiki repository have changed or no longer apply.";
export declare const WIKI_PROMPT_RETIREMENT_NOTICE = "The earlier Wiki memory instructions no longer apply.";
export declare const WIKI_OVERVIEW_SECTION_NAME = "vicissitude-plume:wiki-overview";
export declare const WIKI_OVERVIEW_SECTION_ORDER = 410;
export declare const WIKI_OVERVIEW_REPLACEMENT_NOTICE = "The earlier Wiki short index overview from the selected Wiki repository has changed or no longer applies.";
export declare const WIKI_OVERVIEW_RETIREMENT_NOTICE = "The earlier Wiki short index overview no longer applies.";
/** Keeps the memory-prompt and overview sections of each live Agent aligned with Session state. */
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
    private disposeRegistration;
    private ensureRegistration;
    private effectiveTexts;
    private attach;
    /** Install Agent listeners and register sections for Agents already alive. */
    start(): Promise<void>;
    /** Recompute every live Agent after a repository, prompt, branch, or commit change. */
    refreshAll(): Promise<void>;
    /** Recompute one Session after its repository selection or injection switches changed. */
    refreshSession(sessionId: string): Promise<void>;
    /** Dispose one Agent's registrations and cached text. */
    forget(sessionId: string): void;
    /** Remove every Agent-owned section; later assemblies retire the sources normally. */
    dispose(): void;
}
//# sourceMappingURL=prompt-injection.d.ts.map