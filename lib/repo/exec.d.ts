/**
 * Per-repository git invocation with optional stored HTTPS credential
 * injection. The secret is resolved from DSH credentials for each call and
 * passed only through the child environment.
 * @module @trisetide/vicissitude-plume/repo/exec
 */
import type { CredentialService } from './credentials.ts';
import type { GitAskpass } from './git.ts';
import { type GitOutput, type GitRunOptions } from './git.ts';
import type { RepositoryRecord } from '../types.ts';
export interface RepoGitDeps {
    readonly credentials: CredentialService;
    readonly askpass: GitAskpass;
}
/** Bound git runner for one repository record. */
export declare class RepoGit {
    private readonly deps;
    readonly repo: RepositoryRecord;
    constructor(deps: RepoGitDeps, repo: RepositoryRecord);
    private auth;
    /** Run git against the repository with auth and env merged. */
    run(args: readonly string[], options?: Omit<GitRunOptions, 'cwd'>): Promise<GitOutput>;
    /** Run git and return trimmed UTF-8 stdout. */
    text(args: readonly string[], options?: Omit<GitRunOptions, 'cwd'>): Promise<string>;
}
//# sourceMappingURL=exec.d.ts.map