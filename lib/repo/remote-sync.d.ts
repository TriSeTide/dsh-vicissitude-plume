/**
 * Generic remote synchronization over the existing Git CLI runner.
 *
 * `git fetch --no-tags origin` updates the origin tracking refs; the local
 * branch is then compared with `refs/remotes/origin/<branch>`. Only a local
 * commit that is a strict ancestor of the remote commit is fast-forwarded,
 * with an expected-old CAS. Checked-out branches persist the crash-safe
 * pending reconciliation pair before moving the ref and use `read-tree`'s
 * safe worktree switch; non-checked-out branches only move the ref and
 * rebuild that branch's search cache. Diverged histories are never merged,
 * rebased or force-pushed. No provider-specific API or URL host is involved.
 * @module @trisetide/vicissitude-plume/repo/remote-sync
 */
import type { SyncState } from '../types.ts';
import type { SearchService } from '../wiki/search.ts';
import { type RepoManager } from './manager.ts';
/** Services needed to fetch, fast-forward, reconcile and rebuild derived caches. */
export interface RemoteSyncDeps {
    readonly manager: RepoManager;
    readonly search: SearchService;
}
/** Strict mode throws on any unsafe or failed synchronization; non-strict records state only. */
export interface RemoteSyncOptions {
    readonly strict?: boolean;
    readonly signal?: AbortSignal;
}
/** Outcome of one remote synchronization check. */
export type RemoteSyncStatus = 'no-origin' | 'up-to-date' | 'fast-forwarded' | 'ahead' | 'diverged' | 'failed' | 'missing';
/** Structured result of one remote synchronization check. */
export interface RemoteSyncResult {
    readonly repoId: string;
    readonly branch: string;
    readonly status: RemoteSyncStatus;
    readonly previousHead: string | null;
    /** Local branch head after the check. */
    readonly head: string | null;
    readonly remoteHead: string | null;
    /** Whether the local branch ref moved. */
    readonly changed: boolean;
    /** Whether the checked-out branch's worktree and index were advanced. */
    readonly worktreeUpdated: boolean;
    readonly cacheRebuilt: boolean;
    readonly cacheProblem: string | null;
    readonly recovery: string | null;
    readonly sync: SyncState;
    readonly message: string | null;
}
/**
 * Fetch origin and fast-forward `branch` when, and only when, it is safe.
 * With `strict`, every unsafe or failed check throws a WikiError after
 * recording the per-branch sync state; refs and files are left untouched
 * except when a fast-forward already moved the ref and worktree reconciliation
 * was blocked (recorded as recovery). In non-strict mode the outcome is
 * returned for event-triggered background synchronization.
 * @param deps - repository manager and search cache service
 * @param repoId - configured repository id
 * @param branch - target local branch; omitted uses the repository default branch
 * @param options - strict mode and abort signal
 * @returns the synchronization outcome and resulting sync state
 */
export declare function syncRemoteBranch(deps: RemoteSyncDeps, repoId: string, branch?: string, options?: RemoteSyncOptions): Promise<RemoteSyncResult>;
//# sourceMappingURL=remote-sync.d.ts.map