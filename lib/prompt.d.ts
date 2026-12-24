/**
 * Per-repository Wiki memory prompt defaults and validation helpers.
 * The text is injected only through DSH systemPrompt sections; it is never
 * written into a Wiki repository or sent as a user message.
 * @module @trisetide/vicissitude-plume/prompt
 */
import type { RepositoryPrompt } from './types.ts';
/** Default memory prompt copied verbatim into every repository that has no stored prompt. */
export declare const DEFAULT_WIKI_MEMORY_PROMPT: string;
/** Maximum accepted prompt length in UTF-16 code units. */
export declare const MAX_WIKI_MEMORY_PROMPT_LENGTH = 20000;
/** Fresh default prompt configuration for a repository record. */
export declare function defaultRepositoryPrompt(): RepositoryPrompt;
/** Normalize a stored prompt; missing or unusable values migrate to the enabled default. */
export declare function normalizeStoredPrompt(value: unknown): RepositoryPrompt;
export type RepositoryPromptValidation = {
    readonly ok: true;
    readonly prompt: RepositoryPrompt;
} | {
    readonly ok: false;
    readonly message: string;
};
/** Validate a complete prompt supplied by the settings dialog. */
export declare function validateRepositoryPrompt(value: unknown): RepositoryPromptValidation;
/** Merge and validate a partial prompt patch; omitted fields keep their current values. */
export declare function mergeRepositoryPrompt(current: RepositoryPrompt, patch: unknown): RepositoryPromptValidation;
//# sourceMappingURL=prompt.d.ts.map