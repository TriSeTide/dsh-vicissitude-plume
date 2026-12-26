/**
 * Host service of Vicissitude-Plume: composes state, repositories, sessions,
 * tools and the read-only browser RPC surface. Every Remote method is also
 * callable from the Web Client through the Connection RPC namespace
 * `vicissitudePlume`.
 * @module @trisetide/vicissitude-plume/service
 */
import type { Context } from '@deepseek-ai/cordis';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { StateStore } from './state.ts';
import type { CredentialView, RepositoryInput, RepositoryPatch, RepositoryPrompt, RepoView } from './types.ts';
import { WIKI_TOOL_NAMES } from './types.ts';
import { CredentialService, type CredentialInput } from './repo/credentials.ts';
import { GitAskpass } from './repo/git.ts';
import { RepoManager, type ConnectionTestResult } from './repo/manager.ts';
import { SessionLocator } from './session/locator.ts';
import { SessionBindings } from './session/bindings.ts';
import { ToolGate } from './session/tool-gate.ts';
import { WikiPromptInjector } from './session/prompt-injection.ts';
import { SearchService, type SearchInput, type SearchResponse } from './wiki/search.ts';
import { WikiService, type HistoryInput, type ReadInput } from './wiki/service.ts';
import { GraphService, type GraphInput, type WikiGraph } from './wiki/graph.ts';
import { type WikiCommitInput, type WikiCommitResult } from './wiki/commit.ts';
export interface HostSnapshot {
    readonly repos: readonly RepoView[];
    readonly credentials: readonly CredentialView[];
    readonly stateDir: string;
}
export interface CredentialLoginResult {
    readonly ok: boolean;
    readonly message: string;
    readonly code?: string;
    readonly snapshot: HostSnapshot;
}
export interface PickerSnapshot {
    readonly sessionId: string;
    readonly repoId: string | null;
    readonly workspaceKey: string;
    readonly injectMemoryPrompt: boolean;
    readonly injectOverview: boolean;
    readonly repos: readonly RepoView[];
}
export declare class VicissitudePlumeService extends TypertRemoteService {
    readonly ctx: Context;
    readonly config: {
        readonly stateDir: string;
    };
    readonly store: StateStore;
    readonly credentials: CredentialService;
    readonly manager: RepoManager;
    readonly search: SearchService;
    readonly wiki: WikiService;
    readonly graph: GraphService;
    readonly locator: SessionLocator;
    readonly bindings: SessionBindings;
    readonly gate: ToolGate;
    readonly prompt: WikiPromptInjector;
    readonly askpass: GitAskpass;
    private readonly locks;
    private readonly lifetime;
    private started;
    /** Resolves after the non-blocking startup synchronization pass settled (awaitable by tests/callers). */
    startupSync: Promise<void>;
    constructor(ctx: Context, config: {
        readonly stateDir: string;
    });
    /** Wait for state and register tools/listeners; called once from apply(). */
    init(): Promise<void>;
    private emitChange;
    /** Run a repository-mutating callback under the in-process repository lock. */
    withRepoLock<T>(repoId: string, task: () => Promise<T>): Promise<T>;
    /**
     * Best-effort sync of one Session's selected repository before a model step.
     * Never throws: the branch sync state carries any failure, and prompt caches
     * refresh only after a fast-forward actually changed local refs.
     */
    private syncSessionRepository;
    /**
     * Non-blocking startup pass over every configured repository, sequentially.
     * Uses the non-strict sync (failures become branch state) and a disposed
     * plugin stops between repositories; no repository failure escapes here.
     */
    private runStartupSync;
    private snapshot;
    /** Read the complete secret-free settings snapshot. */
    state(): Promise<HostSnapshot>;
    /** Add and initialize (or validate) a local/remote Wiki repository. */
    addRepo(input: RepositoryInput): Promise<HostSnapshot>;
    /** Edit name, branch, credential reference, or autoPush of a repository. */
    updateRepo(input: {
        repoId: string;
        patch: RepositoryPatch;
    }): Promise<HostSnapshot>;
    /** Save one repository's memory prompt configuration. */
    setRepoPrompt(input: {
        repoId: string;
        prompt: RepositoryPrompt;
    }): Promise<HostSnapshot>;
    /** Delete repository configuration (files and bindings are kept). */
    deleteRepo(repoId: string): Promise<HostSnapshot>;
    /** Fetch and fast-forward one branch when safe, then retry its push without force; merge/rebase remain disabled. */
    retrySync(repoId: string, branch?: string): Promise<HostSnapshot>;
    /**
     * Pull one branch (default branch when omitted): fetch origin, fast-forward
     * only a local ancestor, rebuild that branch's search index, then refresh
     * prompt caches. Never pushes, merges, rebases, or force-pushes. The cache
     * is checked even when the strict sync fails so callers never keep a stale
     * index; the original sync error remains the reported failure.
     */
    pullRepo(repoId: string, branch?: string): Promise<HostSnapshot>;
    /** Retry safe reconciliation of a pending commit / recovery marker without ever forcing a checkout. */
    repairRepo(repoId: string): Promise<HostSnapshot>;
    /** Test a remote location with an optional stored credential. */
    testConnection(input: {
        location: string;
        credentialRef?: string | null;
    }): Promise<ConnectionTestResult>;
    /** Test one configured repository's remote. */
    testRepo(repoId: string): Promise<ConnectionTestResult>;
    /** Add a reusable Git credential profile (secret is set separately). */
    addCredential(input: CredentialInput): Promise<HostSnapshot>;
    /** Edit a credential profile's non-secret fields. */
    updateCredential(input: CredentialInput & {
        credentialId: string;
    }): Promise<HostSnapshot>;
    /** Store an HTTPS credential secret in the DSH credentials service. */
    setCredentialSecret(input: {
        credentialId: string;
        secret: string;
    }): Promise<HostSnapshot>;
    /** Remove an HTTPS credential secret. */
    clearCredentialSecret(credentialId: string): Promise<HostSnapshot>;
    /** Delete an unreferenced credential profile and its stored secret. */
    deleteCredential(credentialId: string): Promise<HostSnapshot>;
    /**
     * Ask the system Git credential helper (GUI or terminal prompt as configured
     * by Git) to sign in for an HTTPS credential, then persist only its username
     * and token through the DSH credentials service.
     */
    loginCredential(credentialId: string): Promise<CredentialLoginResult>;
    /** Resolve a Session's selected repository, inheriting the workspace default when new. */
    getSessionRepo(sessionId: string): Promise<PickerSnapshot>;
    /** Change one Session's repository and update the workspace default; null means no Wiki. */
    setSessionRepo(input: {
        sessionId: string;
        repoId: string | null;
    }): Promise<PickerSnapshot>;
    /** Change one Session's independent prompt/overview injection switches. */
    setSessionInjection(input: {
        sessionId: string;
        injectMemoryPrompt?: boolean;
        injectOverview?: boolean;
    }): Promise<PickerSnapshot>;
    browse(input: {
        repoId: string;
        includeArchived?: boolean;
        branch?: string;
    }): Promise<Awaited<ReturnType<WikiService['listPages']>>>;
    browserSearch(input: {
        repoId: string;
    } & SearchInput): Promise<SearchResponse>;
    browserRead(input: {
        repoId: string;
    } & ReadInput): Promise<unknown>;
    browserHistory(input: {
        repoId: string;
    } & HistoryInput): Promise<unknown>;
    browserLint(input: {
        repoId: string;
        branch?: string;
    }): Promise<unknown>;
    browserGraph(input: {
        repoId: string;
    } & GraphInput): Promise<WikiGraph>;
    private repoForTool;
    /** Backend of wiki_search. */
    toolSearch(sessionId: string | undefined, hasToolStep: boolean, input: SearchInput, signal: AbortSignal): Promise<SearchResponse>;
    /** Backend of wiki_read. */
    toolRead(sessionId: string | undefined, hasToolStep: boolean, input: ReadInput, signal: AbortSignal): Promise<unknown>;
    /** Backend of wiki_history. */
    toolHistory(sessionId: string | undefined, hasToolStep: boolean, input: HistoryInput, signal: AbortSignal): Promise<unknown>;
    /** Backend of wiki_lint. */
    toolLint(sessionId: string | undefined, hasToolStep: boolean, input: {
        readonly branch?: unknown;
    }, signal: AbortSignal): Promise<unknown>;
    /** Backend of wiki_commit (the only writing tool). */
    toolCommit(sessionId: string | undefined, hasToolStep: boolean, input: WikiCommitInput, signal: AbortSignal): Promise<WikiCommitResult>;
}
export { WIKI_TOOL_NAMES };
//# sourceMappingURL=service.d.ts.map