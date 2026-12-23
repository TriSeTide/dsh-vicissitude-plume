/**
 * Target-branch helpers shared by the five tools and the browser RPC.
 * A branch is always a local branch name validated with `git check-ref-format`
 * and resolved through `refs/heads/<name>`; arbitrary revisions are never
 * accepted as branch names.
 * @module @trisetide/vicissitude-plume/repo/branches
 */
import { WikiError } from '../errors.ts';
import type { RepositoryRecord } from '../types.ts';
/** Validate a local branch name (not a revision) through git check-ref-format. */
export declare function validateBranchName(cwd: string, value: unknown, signal?: AbortSignal): Promise<string>;
/** Error that always lists the local branches the caller can choose instead. */
export declare function branchNotFoundError(branch: string, defaultBranch: string, availableBranches: readonly string[]): WikiError;
export interface BranchContext {
    readonly record: RepositoryRecord;
    readonly branch: string;
    readonly head: string;
    readonly availableBranches: readonly string[];
    readonly isDefault: boolean;
}
/** Resolve an optional branch argument to an existing local branch and its HEAD commit. */
export declare function resolveBranch(manager: {
    requireRecord(repoId: string): Promise<RepositoryRecord>;
}, repoId: string, requested?: unknown, signal?: AbortSignal): Promise<BranchContext>;
//# sourceMappingURL=branches.d.ts.map