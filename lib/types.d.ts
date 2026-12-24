/**
 * Host-side data model of Vicissitude-Plume.
 * @module @trisetide/vicissitude-plume/types
 */
export type RepositoryKind = 'local' | 'remote';
/** The ref switch a commit made, remembered before update-ref for crash-safe reconciliation. */
export interface PendingReconcile {
    readonly oldHead: string;
    readonly newHead: string;
}
/** Per-repository system prompt text configuration. */
export interface RepositoryPrompt {
    /** Prompt text injected for a Session that enables memory-prompt injection. */
    readonly text: string;
}
/** Partial prompt patch accepted by repository updates. */
export interface RepositoryPromptPatch {
    readonly text?: string;
}
/** Persistent, secret-free configuration and last known sync state of one Wiki. */
export interface RepositoryRecord {
    readonly repoId: string;
    readonly name: string;
    readonly kind: RepositoryKind;
    /** Local absolute path, or the remote URL exactly as configured (never logged with userinfo). */
    readonly location: string;
    /** Absolute working tree used for git commands (local path, or the managed clone). */
    readonly localPath: string;
    /** Default branch: every tool uses it when its optional `branch` argument is omitted. */
    readonly branch: string;
    /** Branch fixed at migration time for accepting pre-multi-branch (branch-less) request fingerprints. */
    readonly legacyFingerprintBranch: string;
    readonly credentialRef: string | null;
    readonly autoPush: boolean;
    readonly formatVersion: 1;
    readonly createdAt: string;
    readonly updatedAt: string;
    /** Set when HEAD moved but workspace or cache reconciliation failed; null when healthy. */
    readonly recovery: string | null;
    /** Non-null from before update-ref until worktree + cache are reconciled after the switch. */
    readonly pendingReconcile: PendingReconcile | null;
    /** Last known sync facts; live git state is recomputed by the view builder. */
    readonly sync: SyncState;
    /** Per-branch sync state for non-default branches. The default branch keeps using `sync` for compatibility. */
    readonly branchSync: Readonly<Record<string, SyncState>>;
    /** Memory prompt injected only while this repository is selected by a Session. */
    readonly prompt: RepositoryPrompt;
}
export interface SyncState {
    /** idle: no remote operation yet; pending: local commits await push; synced: last push succeeded. */
    readonly state: 'idle' | 'pending' | 'synced' | 'failed' | 'diverged';
    readonly lastError: string | null;
    readonly lastErrorCode: string | null;
    readonly lastAttemptAt: string | null;
    readonly commitsAhead: number;
}
export interface CredentialMeta {
    readonly credentialId: string;
    readonly name: string;
    /** HTTPS uses a DSH-stored username/token; SSH relies on the system ssh-agent. */
    readonly type: 'https' | 'ssh';
    readonly username: string | null;
    /** Normalized Git server host (hostname[:port]) for system Git sign-in; null for legacy/hostless records. */
    readonly host: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
}
/** Per-session repository selection and injection switches. */
export interface BindingEntry {
    readonly repoId: string | null;
    readonly injectMemoryPrompt: boolean;
    readonly injectOverview: boolean;
    readonly updatedAt: string;
}
/** Workspace-default selection inherited only as a repoId; session switches are never inherited. */
export interface WorkspaceDefaultEntry {
    readonly repoId: string | null;
    readonly updatedAt: string;
}
/** Partial session injection-switch patch. */
export interface SessionInjectionPatch {
    readonly injectMemoryPrompt?: boolean;
    readonly injectOverview?: boolean;
}
/** Live view of one repository for the UI and RPC callers. */
export interface RepoView extends RepositoryRecord {
    /** Masked location safe for display and logs. */
    readonly locationDisplay: string;
    readonly initialized: boolean;
    readonly currentBranch: string | null;
    /** Local branch names available for reads and commits (sorted). */
    readonly availableBranches: readonly string[];
    readonly head: string | null;
    readonly dirty: boolean;
    readonly ready: boolean;
    /** UI-facing status: ready, needs-auth, sync-pending, sync-failed, diverged, unavailable, error. */
    readonly status: 'ready' | 'needs-auth' | 'sync-pending' | 'sync-failed' | 'diverged' | 'unavailable' | 'error';
    readonly lastError: string | null;
    readonly commitsAhead: number;
}
/** Non-secret credential view; the secret is never returned. */
export interface CredentialView extends CredentialMeta {
    readonly secretSet: boolean;
}
/** Add/edit patch accepted from the settings UI. */
export interface RepositoryInput {
    name: string;
    location: string;
    branch?: string;
    credentialRef?: string | null;
    autoPush?: boolean;
}
export interface RepositoryPatch {
    name?: string;
    location?: string;
    branch?: string;
    credentialRef?: string | null;
    autoPush?: boolean;
    prompt?: RepositoryPromptPatch;
}
export declare const WIKI_TOOL_NAMES: readonly ["wiki_search", "wiki_read", "wiki_commit", "wiki_history", "wiki_lint"];
export type WikiToolName = (typeof WIKI_TOOL_NAMES)[number];
export declare const WIKI_TOOL_NAME_ZH: Record<WikiToolName, string>;
/** Maximum number of operations accepted by one wiki_commit call. */
export declare const MAX_WIKI_COMMIT_OPERATIONS = 200;
//# sourceMappingURL=types.d.ts.map