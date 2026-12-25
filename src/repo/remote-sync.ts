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

import { WikiError, errorCode, errorMessage, type WikiErrorCode } from '../errors.ts'
import { nowIso } from '../state.ts'
import type { SyncState } from '../types.ts'
import type { SearchService } from '../wiki/search.ts'
import { validateBranchName } from './branches.ts'
import { classifyGitFailure, redactText, type GitOutput } from './git.ts'
import {
  branchCommit, commitsAhead, commitsBetween, currentBranch, isAncestor, remoteBranchCommit, worktreeStatus,
} from './gitRepo.ts'
import { syncForBranch, type RepoManager } from './manager.ts'
import { finishCommitReconcile, inspectWorktree, reconcileBeforeWrite } from './reconcile.ts'

/** Services needed to fetch, fast-forward, reconcile and rebuild derived caches. */
export interface RemoteSyncDeps {
  readonly manager: RepoManager
  readonly search: SearchService
}

/** Strict mode throws on any unsafe or failed synchronization; non-strict records state only. */
export interface RemoteSyncOptions {
  readonly strict?: boolean
  readonly signal?: AbortSignal
}

/** Outcome of one remote synchronization check. */
export type RemoteSyncStatus =
  | 'no-origin'
  | 'up-to-date'
  | 'fast-forwarded'
  | 'ahead'
  | 'diverged'
  | 'failed'
  | 'missing'

/** Structured result of one remote synchronization check. */
export interface RemoteSyncResult {
  readonly repoId: string
  readonly branch: string
  readonly status: RemoteSyncStatus
  readonly previousHead: string | null
  /** Local branch head after the check. */
  readonly head: string | null
  readonly remoteHead: string | null
  /** Whether the local branch ref moved. */
  readonly changed: boolean
  /** Whether the checked-out branch's worktree and index were advanced. */
  readonly worktreeUpdated: boolean
  readonly cacheRebuilt: boolean
  readonly cacheProblem: string | null
  readonly recovery: string | null
  readonly sync: SyncState
  readonly message: string | null
}

function shortCommit(oid: string | null | undefined): string {
  return oid === null || oid === undefined || oid === '' ? 'none' : oid.slice(0, 12)
}

function syncValue(
  state: SyncState['state'], attemptAt: string, commitsAhead: number, lastError: string | null = null, lastErrorCode: string | null = null,
): SyncState {
  return { state, lastError, lastErrorCode, lastAttemptAt: attemptAt, commitsAhead }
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
export async function syncRemoteBranch(
  deps: RemoteSyncDeps, repoId: string, branch?: string, options: RemoteSyncOptions = {},
): Promise<RemoteSyncResult> {
  const { manager, search } = deps
  const { strict = false, signal } = options
  const signalOption = signal === undefined ? {} : { signal }
  let record = await manager.requireRecord(repoId)
  const target = branch === undefined ? record.branch : await validateBranchName(record.localPath, branch, signal)
  const previousSync = syncForBranch(record, target)
  const attemptAt = nowIso()
  let remoteHead: string | null = null

  const result = (status: RemoteSyncStatus, fields: Partial<RemoteSyncResult> = {}): RemoteSyncResult => ({
    repoId, branch: target, status, previousHead: null, head: null, remoteHead,
    changed: false, worktreeUpdated: false, cacheRebuilt: false, cacheProblem: null, recovery: null,
    sync: previousSync, message: null, ...fields,
  })

  const aborted = async (): Promise<RemoteSyncResult> => {
    if (strict) throw new WikiError('WIKI_GIT_FAILED', 'remote update check aborted; nothing was committed or overwritten')
    return result('failed', { message: 'remote update check aborted' })
  }

  const fail = async (
    code: WikiErrorCode, message: string, kind: 'failed' | 'diverged' = 'failed', fields: Partial<RemoteSyncResult> = {},
  ): Promise<RemoteSyncResult> => {
    record = await manager.requireRecord(repoId)
    const head = await branchCommit(record.localPath, target, signal).catch(() => undefined) ?? null
    const ahead = head === null ? 0 : await commitsAhead(record.localPath, target, true, signal).catch(() => previousSync.commitsAhead)
    // A local branch that is still ahead and a previously pending branch keep
    // their pending state instead of being reported as a clean failure.
    const keepPending = kind === 'failed' && (ahead > 0 || previousSync.state === 'pending')
    const next = syncValue(
      kind === 'diverged' ? 'diverged' : keepPending ? 'pending' : 'failed',
      attemptAt, ahead, message, code,
    )
    await manager.setBranchSync(repoId, target, next)
    const outcome = result(kind === 'diverged' ? 'diverged' : 'failed', { head, sync: next, message, ...fields })
    if (strict) {
      throw new WikiError(code, `nothing was committed or overwritten; ${message}`, {
        details: { repoId, branch: target, localHead: head, remoteHead },
      })
    }
    return outcome
  }

  // Finish any interruptible commit/recovery state before reading refs again.
  if (record.pendingReconcile !== null || record.recovery !== null) {
    try {
      await reconcileBeforeWrite(deps, repoId, undefined, signal)
      record = await manager.requireRecord(repoId)
    } catch (error: unknown) {
      if (signal?.aborted === true) return await aborted()
      return await fail(errorCode(error) as WikiErrorCode, `repository recovery blocked remote synchronization: ${redactText(errorMessage(error))}`)
    }
  }

  const runner = await manager.gitForRepo(repoId)
  let origin: GitOutput
  try {
    origin = await runner.run(['remote', 'get-url', 'origin'], { allowNonZero: true, ...signalOption })
  } catch (error: unknown) {
    if (signal?.aborted === true) return await aborted()
    return await fail('WIKI_GIT_FAILED', `cannot inspect origin remote: ${redactText(errorMessage(error))}`)
  }
  if (origin.code !== 0 || origin.stdout.toString('utf8').trim() === '') {
    const head = await branchCommit(record.localPath, target, signal).catch(() => undefined) ?? null
    return result('no-origin', { previousHead: head, head })
  }

  let fetched: GitOutput
  try {
    fetched = await runner.run(['fetch', '--no-tags', 'origin'], {
      timeoutMs: 120_000, allowNonZero: true, ...signalOption,
    })
  } catch (error: unknown) {
    if (signal?.aborted === true) return await aborted()
    const code: WikiErrorCode = errorCode(error) === 'WIKI_GIT_UNAVAILABLE' ? 'WIKI_GIT_UNAVAILABLE' : 'WIKI_GIT_FAILED'
    return await fail(code, `remote update check failed for origin/${target}: ${redactText(errorMessage(error))}`)
  }
  if (fetched.code !== 0) {
    if (signal?.aborted === true) return await aborted()
    const detail = redactText(fetched.stderr.trim() || `exit code ${String(fetched.code)}`)
    const code: WikiErrorCode = classifyGitFailure(fetched.stderr)
    return await fail(code, `remote update check failed for origin/${target}: ${detail}`)
  }

  record = await manager.requireRecord(repoId)
  const cwd = record.localPath
  let localHead: string | null
  try {
    localHead = await branchCommit(cwd, target, signal) ?? null
    remoteHead = await remoteBranchCommit(cwd, target, signal) ?? null
  } catch (error: unknown) {
    if (signal?.aborted === true) return await aborted()
    return await fail('WIKI_GIT_FAILED', `cannot read local branch ${target} or origin/${target}: ${redactText(errorMessage(error))}`)
  }

  if (remoteHead === null) {
    if (localHead === null) return result('missing')
    const ahead = await commitsAhead(cwd, target, true, signal).catch(() => previousSync.commitsAhead)
    const next = syncValue('pending', attemptAt, ahead)
    await manager.setBranchSync(repoId, target, next)
    return result('ahead', {
      previousHead: localHead, head: localHead, sync: next,
      message: `origin/${target} has no branch ${target}; local commits remain local`,
    })
  }
  if (localHead === null) {
    return await fail(
      'WIKI_REMOTE_DIVERGED',
      `local branch ${target} does not exist but origin/${target} (${shortCommit(remoteHead)}) does; refusing to create or overwrite it automatically`,
      'diverged',
    )
  }
  if (localHead === remoteHead) {
    const next = syncValue('synced', attemptAt, 0)
    await manager.setBranchSync(repoId, target, next)
    return result('up-to-date', { previousHead: localHead, head: localHead, sync: next })
  }

  let localIsAncestor: boolean
  let remoteIsAncestor = false
  try {
    localIsAncestor = await isAncestor(cwd, localHead, remoteHead, signal)
    if (!localIsAncestor) remoteIsAncestor = await isAncestor(cwd, remoteHead, localHead, signal)
  } catch (error: unknown) {
    if (signal?.aborted === true) return await aborted()
    return await fail('WIKI_GIT_FAILED', `cannot compare local branch ${target} with origin/${target}: ${redactText(errorMessage(error))}`)
  }
  if (!localIsAncestor) {
    if (remoteIsAncestor) {
      const ahead = await commitsBetween(cwd, remoteHead, localHead, signal).catch(() => previousSync.commitsAhead)
      const next = syncValue('pending', attemptAt, ahead)
      await manager.setBranchSync(repoId, target, next)
      return result('ahead', { previousHead: localHead, head: localHead, sync: next })
    }
    return await fail(
      'WIKI_REMOTE_DIVERGED',
      `local branch ${target} (${shortCommit(localHead)}) and origin/${target} (${shortCommit(remoteHead)}) have diverged; automatic merge, rebase, and force-push are disabled — reconcile manually`,
      'diverged',
    )
  }

  const checkedOut = (await currentBranch(cwd, signal === undefined ? {} : { signal })) === target
  if (checkedOut) {
    const info = await inspectWorktree(cwd, signal)
    if (!info.cleanRelativeHead) {
      let summary = ''
      try { summary = (await worktreeStatus(cwd, signal)).changes.slice(0, 5).join('; ') } catch { summary = '' }
      return await fail(
        'WIKI_WORKTREE_DIRTY',
        `cannot fast-forward ${target} from ${shortCommit(localHead)} to ${shortCommit(remoteHead)}: local worktree has uncommitted or untracked changes${summary === '' ? '' : ` (${summary})`}; no files were overwritten`,
      )
    }
    await manager.setPendingReconcile(repoId, { oldHead: localHead, newHead: remoteHead })
    const update = await runner.run([
      'update-ref', '-m', `wiki_sync fast-forward ${target}`, `refs/heads/${target}`, remoteHead, localHead,
    ], { allowNonZero: true, ...signalOption })
    if (update.code !== 0) {
      const after = await branchCommit(cwd, target, signal).catch(() => undefined)
      const latest = await manager.requireRecord(repoId)
      if (latest.pendingReconcile?.oldHead === localHead && latest.pendingReconcile.newHead === remoteHead) {
        await manager.setPendingReconcile(repoId, null)
      }
      if (after !== localHead) {
        return await fail('WIKI_REF_CONFLICT', `branch ${target} moved concurrently before fast-forward (expected ${shortCommit(localHead)}, found ${shortCommit(after)}); no files were overwritten`)
      }
      return await fail('WIKI_GIT_FAILED', `cannot fast-forward branch ${target} atomically: ${redactText(update.stderr.trim() || `exit code ${String(update.code)}`)}`)
    }
    let problem: string | null = null
    try {
      problem = await finishCommitReconcile(deps, repoId, target, localHead, remoteHead, signal)
    } catch (error: unknown) {
      problem = `post-fast-forward reconciliation failed: ${redactText(errorMessage(error))}`
      await manager.markRecovery(repoId, problem).catch(() => undefined)
    }
    if (problem !== null) {
      return await fail(
        'WIKI_RECOVERY_CONFLICT',
        `fast-forwarded ${target} ref to origin/${target} (${shortCommit(remoteHead)}) but worktree/cache reconciliation was blocked: ${problem}`,
        'failed', { previousHead: localHead, head: remoteHead, changed: true, recovery: problem },
      )
    }
    const next = syncValue('synced', attemptAt, 0)
    await manager.setBranchSync(repoId, target, next)
    return result('fast-forwarded', {
      previousHead: localHead, head: remoteHead, changed: true, worktreeUpdated: true, cacheRebuilt: true, sync: next,
    })
  }

  const update = await runner.run([
    'update-ref', '-m', `wiki_sync fast-forward ${target}`, `refs/heads/${target}`, remoteHead, localHead,
  ], { allowNonZero: true, ...signalOption })
  if (update.code !== 0) {
    const after = await branchCommit(cwd, target, signal).catch(() => undefined)
    if (after !== localHead) {
      return await fail('WIKI_REF_CONFLICT', `branch ${target} moved concurrently before fast-forward (expected ${shortCommit(localHead)}, found ${shortCommit(after)}); local files were not touched`)
    }
    return await fail('WIKI_GIT_FAILED', `cannot fast-forward branch ${target} atomically: ${redactText(update.stderr.trim() || `exit code ${String(update.code)}`)}`)
  }
  let cacheRebuilt = false
  let cacheProblem: string | null = null
  try {
    await search.ensureFresh(repoId, target, signal)
    cacheRebuilt = true
  } catch (error: unknown) {
    cacheProblem = `cache rebuild failed: ${redactText(errorMessage(error))}`
  }
  const next = syncValue('synced', attemptAt, 0)
  await manager.setBranchSync(repoId, target, next)
  return result('fast-forwarded', {
    previousHead: localHead, head: remoteHead, changed: true, worktreeUpdated: false,
    cacheRebuilt, cacheProblem, recovery: cacheProblem, sync: next, message: cacheProblem,
  })
}
