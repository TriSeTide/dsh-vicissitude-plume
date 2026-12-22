/**
 * LLM Wiki repository format checks and fresh initial structure.
 * @module @trisetide/vicissitude-plume/repo/init
 */
import type { GitIdentity } from '../types.ts';
export declare const MINIMAL_INDEX_BODY: string;
export declare function minimalIndexPage(): string;
/** Write the minimal tracked structure into a fresh empty directory. */
export declare function writeInitialWikiFiles(directory: string): Promise<void>;
/** Validate llm-wiki.json and the wiki tree at one git revision. */
export declare function validateWikiRevision(cwd: string, ref: string, signal?: AbortSignal): Promise<{
    ok: true;
    wikiFiles: number;
} | {
    ok: false;
    error: string;
}>;
/** Validate a working directory's HEAD as a compatible LLM Wiki or throw. */
export declare function assertCompatibleWiki(cwd: string, ref: string, signal?: AbortSignal): Promise<void>;
/** Human-readable summary of the latest commit for a status view. */
export declare function headSummary(cwd: string, head: string, signal?: AbortSignal): Promise<string>;
/**
 * Ensure an attached existing Wiki tracks .cache/ in .gitignore (FR-STORE-01).
 * Only runs when the worktree is clean; the additive commit touches .gitignore
 * alone and follows the configured commit identity.
 */
export declare function ensureGitignoreCacheRule(cwd: string, identity: GitIdentity, signal?: AbortSignal): Promise<void>;
//# sourceMappingURL=init.d.ts.map