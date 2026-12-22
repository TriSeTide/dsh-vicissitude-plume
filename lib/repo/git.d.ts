/**
 * Git CLI adapter: argument-array calls only, bounded by timeout and abort
 * signal, with GIT_TERMINAL_PROMPT disabled and secret-free logging.
 * @module @trisetide/vicissitude-plume/repo/git
 */
export interface GitOutput {
    stdout: Buffer;
    stderr: string;
    code: number;
}
export interface GitRunOptions {
    cwd?: string;
    env?: Record<string, string | undefined>;
    input?: string | Buffer;
    timeoutMs?: number;
    signal?: AbortSignal;
    allowNonZero?: boolean;
}
/** Mask userinfo from URLs before they reach an error message or log. */
export declare function redactLocation(location: string): string;
/** Mask every remote URL found in free text. */
export declare function redactText(text: string): string;
/** Spawn git with no shell and return raw stdout/stderr. */
export declare function runGit(args: readonly string[], options?: GitRunOptions): Promise<GitOutput>;
/** Run git and trim stdout as UTF-8 text. */
export declare function gitText(args: readonly string[], options?: GitRunOptions): Promise<string>;
/** Classify a git stderr failure into a plugin code. */
export declare function classifyGitFailure(stderr: string): 'WIKI_AUTH_FAILED' | 'WIKI_GIT_FAILED';
export interface GitCredentialSecret {
    readonly username: string;
    readonly secret: string;
}
/**
 * A per-call environment that answers git's askpass from memory.
 * The secret travels only through the child environment; no file holds it.
 */
export declare class GitAskpass {
    private readonly stateDir;
    private ready;
    constructor(stateDir: string);
    private prepare;
    /** Environment additions for one git invocation using this credential. */
    env(secret: GitCredentialSecret): Promise<Record<string, string>>;
    /** Prefix that clears system helper influence when an explicit secret is used. */
    static configArgs(): string[];
}
//# sourceMappingURL=git.d.ts.map