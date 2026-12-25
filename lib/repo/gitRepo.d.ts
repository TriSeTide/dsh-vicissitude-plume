/**
 * Low-level Git repository reads and workspace reconciliation built on the
 * subprocess adapter. All ref names and paths go through argument arrays.
 * @module @trisetide/vicissitude-plume/repo/gitRepo
 */
import { type GitRunOptions } from './git.ts';
export interface RepoGitOptions extends Pick<GitRunOptions, 'env' | 'signal' | 'timeoutMs'> {
    cwd: string;
}
/** Resolve HEAD to a commit, or undefined when the repository has no commit yet. */
export declare function headCommit(cwd: string, options?: Pick<RepoGitOptions, 'signal'>): Promise<string | undefined>;
/** Current branch short name, or undefined for a detached HEAD / unborn branch. */
export declare function currentBranch(cwd: string, options?: Pick<RepoGitOptions, 'signal'>): Promise<string | undefined>;
/** Local branch names under refs/heads, sorted. Never includes a remote ref or a revision. */
export declare function listLocalBranches(cwd: string, signal?: AbortSignal): Promise<string[]>;
/** Resolve exactly refs/heads/<branch> to its commit, or undefined when that branch does not exist. */
export declare function branchCommit(cwd: string, branch: string, signal?: AbortSignal): Promise<string | undefined>;
/** Resolve origin's tracking ref for one branch to its commit, or undefined when it does not exist yet. */
export declare function remoteBranchCommit(cwd: string, branch: string, signal?: AbortSignal): Promise<string | undefined>;
/** Whether one commit is a (non-strict) ancestor of another. */
export declare function isAncestor(cwd: string, ancestor: string, descendant: string, signal?: AbortSignal): Promise<boolean>;
/** Count commits reachable from `to` but not from `from`. */
export declare function commitsBetween(cwd: string, from: string, to: string, signal?: AbortSignal): Promise<number>;
/** Whether the working tree (including untracked non-ignored files) is clean. */
export declare function worktreeStatus(cwd: string, signal?: AbortSignal): Promise<{
    clean: boolean;
    changes: string[];
}>;
export interface TreeEntry {
    readonly mode: string;
    readonly type: string;
    readonly oid: string;
    readonly path: string;
}
/** List tracked entries under the given paths at one revision. */
export declare function listTree(cwd: string, ref: string, paths: readonly string[], signal?: AbortSignal): Promise<TreeEntry[]>;
/** Read one git object's raw bytes. */
export declare function readObject(cwd: string, oid: string, signal?: AbortSignal): Promise<Buffer>;
/** Batch-read blobs in one git subprocess. Missing objects are omitted from the map. */
export declare function readBlobs(cwd: string, oids: readonly string[], signal?: AbortSignal): Promise<Map<string, Buffer>>;
export interface CommitInfo {
    readonly commit: string;
    readonly parents: readonly string[];
    readonly timestamp: number;
    readonly isoTime: string;
    readonly authorName: string;
    readonly authorEmail: string;
    readonly message: string;
}
/** Read commit metadata and the full message. */
export declare function commitInfo(cwd: string, commit: string, signal?: AbortSignal): Promise<CommitInfo>;
export interface TrailerSet {
    readonly actorSession: string | null;
    readonly idempotencyKey: string | null;
    readonly requestFingerprint: string | null;
    readonly targetBranch: string | null;
}
/** Parse the plugin's trailers from the last paragraph of a commit message. */
export declare function parseTrailers(message: string): TrailerSet;
/** Whether a path is currently tracked at HEAD. */
export declare function statInTree(cwd: string, ref: string, path: string, signal?: AbortSignal): Promise<TreeEntry | undefined>;
/** Append .cache/ to .git/info/exclude so derived cache files never dirty the worktree. */
export declare function ensureCacheExcluded(cwd: string): Promise<void>;
/** Resolve the tree object id of a commit-ish. */
export declare function revisionTree(cwd: string, ref: string, signal?: AbortSignal): Promise<string | undefined>;
/** Write the current real index as a tree object (no ref changes). */
export declare function indexTree(cwd: string, signal?: AbortSignal): Promise<string | undefined>;
/** Whether the worktree has unstaged changes against the index. */
export declare function hasUnstagedChanges(cwd: string, signal?: AbortSignal): Promise<boolean>;
/** Untracked non-ignored files in the worktree. */
export declare function untrackedFiles(cwd: string, signal?: AbortSignal): Promise<string[]>;
/**
 * Safely advance the real index and worktree between two commits with Git's
 * two-way merge. Unlike checkout-index --force, git refuses and leaves every file
 * untouched when a local modification conflicts with the switch.
 */
export declare function safeSwitchWorktree(cwd: string, oldHead: string, newHead: string, signal?: AbortSignal): Promise<{
    ok: boolean;
    detail: string;
}>;
/** Count commits on one local branch not on its remote tracking branch, or all commits when none is tracked. */
export declare function commitsAhead(cwd: string, branch: string, hasRemote: boolean, signal?: AbortSignal): Promise<number>;
/** Run a git command and report non-zero as a WikiError with a specific code. */
export declare function gitOrThrow(args: readonly string[], options: RepoGitOptions, message?: string, code?: 'WIKI_GIT_FAILED' | 'WIKI_AUTH_FAILED'): Promise<string>;
//# sourceMappingURL=gitRepo.d.ts.map