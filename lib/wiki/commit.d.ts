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
}
export interface WikiCommitInput {
    readonly idempotencyKey?: unknown;
    readonly operations?: unknown;
    readonly note?: unknown;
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
    readonly changeSetId: string;
    readonly parentChangeSetId: string | null;
    readonly head: string;
    readonly replayed: boolean;
    readonly pages: readonly CommitPageResult[];
    readonly sync: SyncState;
    readonly recovery: string | null;
}
export interface CommitContext {
    readonly manager: RepoManager;
    readonly search: SearchService;
    readonly repoId: string;
    readonly sessionId: string;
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