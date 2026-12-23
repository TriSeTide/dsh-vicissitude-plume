/**
 * Crash-safe worktree/cache reconciliation after a plugin ref switch.
 *
 * The pending old/new ref pair is persisted before update-ref. Whenever a
 * pending pair or a recovery marker exists, reconciliation only proceeds when
 * the index still matches a known tree, there are no unstaged/untracked user
 * changes, and git read-tree -m -u accepts the switch. Nothing here ever
 * forces a checkout over user changes.
 * @module @trisetide/vicissitude-plume/repo/reconcile
 */
import type { RepoManager } from './manager.ts';
import type { SearchService } from '../wiki/search.ts';
export interface ReconcileDeps {
    readonly manager: RepoManager;
    readonly search: SearchService;
}
export interface WorktreeInspection {
    readonly head: string | undefined;
    readonly headTree: string | undefined;
    readonly indexTree: string | undefined;
    readonly unstaged: boolean;
    readonly untracked: readonly string[];
    readonly cleanRelativeHead: boolean;
}
/** Inspect the real index and worktree without modifying any file. */
export declare function inspectWorktree(cwd: string, signal?: AbortSignal): Promise<WorktreeInspection>;
/**
 * Reconcile any pending commit / recovery marker before a new write.
 * Throws WIKI_RECOVERY_CONFLICT and leaves every file untouched when local
 * changes make an automatic reconciliation unsafe.
 */
export declare function reconcileBeforeWrite(deps: ReconcileDeps, repoId: string, branch?: string, signal?: AbortSignal): Promise<void>;
/**
 * Reconcile right after a successful update-ref. Never throws for a blocked
 * switch: the commit is durable, so the problem is recorded as recovery and
 * returned. A test hook may throw to simulate a crash (pending state remains).
 */
export declare function finishCommitReconcile(deps: ReconcileDeps, repoId: string, branch: string, oldHead: string, newHead: string, signal?: AbortSignal, beforeWorktreeSync?: (info: {
    oldHead: string;
    newHead: string;
}) => Promise<void> | void): Promise<string | null>;
//# sourceMappingURL=reconcile.d.ts.map