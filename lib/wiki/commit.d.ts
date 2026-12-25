/**
 * The single write path: validate a batch of page operations, build a new
 * Git tree/commit with plumbing in a temporary index, atomically switch HEAD
 * with an expected-old update-ref, then reconcile the worktree and cache.
 * @module @trisetide/vicissitude-plume/wiki/commit
 */
import type { RepoManager } from '../repo/manager.ts';
import type { SyncState } from '../types.ts';
import { type SearchService } from './search.ts';
export type CommitAction = 'create' | 'revise' | 'archive' | 'restore';
export interface CommitOperationInput {
    readonly op?: unknown;
    readonly tempKey?: unknown;
    readonly title?: unknown;
    readonly kind?: unknown;
    readonly path?: unknown;
    readonly body?: unknown;
    readonly sourceRefs?: unknown;
    readonly pageId?: unknown;
    readonly baseRevision?: unknown;
    readonly aliases?: unknown;
    readonly sourceId?: unknown;
    readonly record?: unknown;
    readonly rawContent?: unknown;
}
/** Result of a source record created by wiki_commit. */
export interface CommitSourceResult {
    readonly sourceId: string;
    readonly path: string;
    readonly revision: string;
    readonly rawPath: string | null;
}
export interface WikiCommitInput {
    readonly idempotencyKey?: unknown;
    readonly operations?: unknown;
    readonly note?: unknown;
    /** Target local branch; omitted uses the repository default branch. */
    readonly branch?: unknown;
    /** Explicitly create the target branch from the default branch HEAD before committing. */
    readonly createBranch?: unknown;
}
export interface CommitPageResult {
    readonly pageId: string;
    readonly path: string;
    readonly revision: string;
    readonly title: string;
    readonly status: 'active' | 'archived';
    readonly kind?: string;
    readonly action: CommitAction;
}
export interface WikiCommitResult {
    readonly repoId: string;
    readonly branch: string;
    readonly createdBranch: boolean;
    readonly changeSetId: string;
    readonly parentChangeSetId: string | null;
    readonly head: string;
    readonly replayed: boolean;
    readonly pages: readonly CommitPageResult[];
    readonly sources: readonly CommitSourceResult[];
    readonly sync: SyncState;
    readonly recovery: string | null;
}
/** Normalize the optional commit note exactly as the pre-multibranch implementation did. */
export declare function normalizeCommitNote(value: unknown): string | undefined;
/** Fixed branch-scoped request fingerprint for commits written since the multi-branch fix. */
export declare function branchRequestFingerprint(operations: unknown, normalizedNote: string | undefined, branch: string): string;
/** Original pre-multibranch fingerprint (operations + normalized note only), accepted only for legacy commits. */
export declare function legacyRequestFingerprint(operations: unknown, normalizedNote: string | undefined): string;
export interface CommitContext {
    readonly manager: RepoManager;
    readonly search: SearchService;
    readonly repoId: string;
    readonly sessionId: string;
    /** Refresh prompt/overview caches after a pre-commit fast-forward moved local refs. */
    readonly onRemoteAdvanced?: () => Promise<void> | void;
}
/** Test-only hooks; production calls omit them. */
export interface CommitHooks {
    readonly beforeUpdateRef?: (info: {
        oldHead: string;
        newHead: string;
    }) => Promise<void> | void;
    readonly afterUpdateRef?: (info: {
        oldHead: string;
        newHead: string;
    }) => Promise<void> | void;
    readonly beforeWorktreeSync?: (info: {
        oldHead: string;
        newHead: string;
    }) => Promise<void> | void;
}
/** Execute one wiki_commit batch. Caller must already hold the repository lock. */
export declare function executeWikiCommit(ctx: CommitContext, input: WikiCommitInput, signal?: AbortSignal, hooks?: CommitHooks): Promise<WikiCommitResult>;
//# sourceMappingURL=commit.d.ts.map