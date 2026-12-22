/**
 * Per-repository git invocation with optional stored HTTPS credential
 * injection. The secret is resolved from DSH credentials for each call and
 * passed only through the child environment.
 * @module @trisetide/vicissitude-plume/repo/exec
 */

import type { CredentialService } from './credentials.ts'
import type { GitAskpass } from './git.ts'
import { runGit, type GitOutput, type GitRunOptions } from './git.ts'
import type { RepositoryRecord } from '../types.ts'

export interface RepoGitDeps {
  readonly credentials: CredentialService
  readonly askpass: GitAskpass
}

/** Bound git runner for one repository record. */
export class RepoGit {
  constructor(private readonly deps: RepoGitDeps, public readonly repo: RepositoryRecord) {}

  private async auth(): Promise<{ prefix: string[]; env: Record<string, string> }> {
    const secret = await this.deps.credentials.secretFor(this.repo.credentialRef)
    if (secret === undefined) return { prefix: [], env: {} }
    return {
      prefix: ['-c', 'credential.helper='],
      env: await this.deps.askpass.env(secret),
    }
  }

  /** Run git against the repository with auth and env merged. */
  async run(args: readonly string[], options: Omit<GitRunOptions, 'cwd'> = {}): Promise<GitOutput> {
    const auth = await this.auth()
    return await runGit([...auth.prefix, ...args], {
      ...options,
      cwd: this.repo.localPath,
      env: { ...options.env, ...auth.env },
    })
  }

  /** Run git and return trimmed UTF-8 stdout. */
  async text(args: readonly string[], options: Omit<GitRunOptions, 'cwd'> = {}): Promise<string> {
    return (await this.run(args, options)).stdout.toString('utf8').trim()
  }
}