/**
 * Multi-repository registry: local/remote initialization, validation, status
 * views, edits, deletion (files kept), and non-force push synchronization.
 * @module @trisetide/vicissitude-plume/repo/manager
 */
import { type StateStore } from '../state.ts';
import type { PendingReconcile, RepositoryInput, RepositoryPatch, RepositoryRecord, RepoView, SyncState } from '../types.ts';
import { CredentialService } from './credentials.ts';
import { RepoGit } from './exec.ts';
import { GitAskpass } from './git.ts';
/** Whether a location string denotes a remote (or URL) rather than a local path. */
export declare function isRemoteLocation(location: string): boolean;
/** Only genuine non-fast-forward / remote-ahead rejections count as divergence. */
export declare function isDivergedPushFailure(stderr: string): boolean;
/** Sync state of one branch: the default branch lives in the legacy `sync` field. */
export declare function syncForBranch(record: Pick<RepositoryRecord, 'branch' | 'sync' | 'branchSync'>, branch: string): SyncState;
export interface RepoManagerDeps {
    readonly stateDir: string;
    readonly store: StateStore;
    readonly credentials: CredentialService;
    readonly askpass: GitAskpass;
}
export interface ConnectionTestResult {
    readonly ok: boolean;
    readonly message: string;
    readonly code?: string;
}
export declare class RepoManager {
    private readonly deps;
    private readonly reposDir;
    constructor(deps: RepoManagerDeps);
    /** Absolute plugin state directory. */
    get stateDir(): string;
    private gitFor;
    /** Bound Git runner (stored credential + askpass) for one configured repository. */
    gitForRepo(repoId: string): Promise<RepoGit>;
    private validateBranch;
    private assertCredentialExists;
    private hasOrigin;
    /** Fresh live view of one repository; never throws for a missing worktree. */
    view(repo: RepositoryRecord): Promise<RepoView>;
    listViews(): Promise<RepoView[]>;
    getRecord(repoId: string): Promise<RepositoryRecord | undefined>;
    requireRecord(repoId: string): Promise<RepositoryRecord>;
    private nextRepoId;
    private validateInputBasics;
    /** Add a local or remote Wiki repository (initialize when safe). */
    addRepository(input: RepositoryInput): Promise<RepoView>;
    private addLocal;
    private addRemote;
    private recordPending;
    /** Update an existing repository's editable configuration. */
    updateRepository(repoId: string, patch: RepositoryPatch): Promise<RepoView>;
    /** Remember the pending ok/next ref pair across the update-ref window. */
    setPendingReconcile(repoId: string, pending: PendingReconcile | null): Promise<void>;
    /** Record or clear a post-commit workspace/cache reconciliation warning. */
    markRecovery(repoId: string, message: string | null): Promise<void>;
    /** Remove repository configuration while keeping all files and bindings. */
    removeRepository(repoId: string): Promise<void>;
    /** Persist one branch's sync state; the default branch keeps using `record.sync`. */
    setBranchSync(repoId: string, branch: string, sync: SyncState): Promise<void>;
    /** After a successful commit: mark pending, maybe auto-push, never throw for push failure. */
    afterCommit(repoId: string, branch: string, signal?: AbortSignal): Promise<SyncState>;
    /** Push one local branch to its same-named remote branch without force. Records per-branch state. */
    pushNow(repoId: string, branch?: string, signal?: AbortSignal): Promise<SyncState>;
    /** Push one branch without force (default branch by default); callers fetch and fast-forward first. */
    retrySync(repoId: string, branch?: string): Promise<RepoView>;
    /** Test reachability of a remote (or validity of a local path) without changing state. */
    testConnection(input: {
        location: string;
        credentialRef?: string | null;
    }): Promise<ConnectionTestResult>;
    /** Test the repository's own stored location and credential. */
    testRepository(repoId: string): Promise<ConnectionTestResult>;
    /** List tracked facts needed by the Wiki service. */
    trackedFiles(repoId: string, ref: string, paths: readonly string[]): Promise<{
        path: string;
        oid: string;
    }[]>;
    readBlobs(repoId: string, oids: readonly string[]): Promise<Map<string, Buffer>>;
}
//# sourceMappingURL=manager.d.ts.map