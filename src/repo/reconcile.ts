/**
 * Crash-safe worktree/cache reconciliation after a plugin ref switch.
 *
 * The pending old/new ref pair is persisted before update-ref. Whenever a
 * pending pair or a recovery marker exists, reconciliation only proceeds when
 * the index still matches a known tree, there are no unstaged/untracked user
 * changes, and git read-tree -m -u accepts the switch. Nothing here ever
 * forces a checkout over user changes.
 * @module @trisetide/vicissitude-plume/repo/reconcile
 */

import { WikiError, errorMessage } from '../errors.ts'
import type { RepoManager } from './manager.ts'
import type { SearchService } from '../wiki/search.ts'
import {
  currentBranch, hasUnstagedChanges, headCommit, indexTree, revisionTree, safeSwitchWorktree, untrackedFiles, worktreeStatus,
} from './gitRepo.ts'

export interface ReconcileDeps {
  readonly manager: RepoManager
  readonly search: SearchService
}

export interface WorktreeInspection {
  readonly head: string | undefined
  readonly headTree: string | undefined
  readonly indexTree: string | undefined
  readonly unstaged: boolean
  readonly untracked: readonly string[]
  readonly cleanRelativeHead: boolean
}

/** Inspect the real index and worktree without modifying any file. */
export async function inspectWorktree(cwd: string, signal?: AbortSignal): Promise<WorktreeInspection> {
  const options = signal === undefined ? {} : { signal }
  const head = await headCommit(cwd, options)
  const headTree = await revisionTree(cwd, 'HEAD', signal)
  const index = await indexTree(cwd, signal)
  const unstaged = await hasUnstagedChanges(cwd, signal)
  const untracked = await untrackedFiles(cwd, signal)
  return {
    head, headTree, indexTree: index, unstaged, untracked,
    cleanRelativeHead: head !== undefined && headTree !== undefined && index === headTree && !unstaged && untracked.length === 0,
  }
}

async function rebuildCache(deps: ReconcileDeps, repoId: string, branch: string, signal?: AbortSignal): Promise<string | null> {
  try {
    await deps.search.ensureFresh(repoId, branch, signal)
    return null
  } catch (error: unknown) {
    return `cache rebuild failed: ${errorMessage(error)}`
  }
}

async function finalizeSynced(deps: ReconcileDeps, repoId: string, branch: string, signal?: AbortSignal): Promise<void> {
  await deps.manager.setPendingReconcile(repoId, null)
  const cacheProblem = await rebuildCache(deps, repoId, branch, signal)
  await deps.manager.markRecovery(repoId, cacheProblem)
}

/**
 * Reconcile any pending commit / recovery marker before a new write.
 * Throws WIKI_RECOVERY_CONFLICT and leaves every file untouched when local
 * changes make an automatic reconciliation unsafe.
 */
export async function reconcileBeforeWrite(deps: ReconcileDeps, repoId: string, branch?: string, signal?: AbortSignal): Promise<void> {
  const record = await deps.manager.requireRecord(repoId)
  const pending = record.pendingReconcile
  if (pending === null && record.recovery === null) return
  const cwd = record.localPath
  const targetBranch = branch ?? (await currentBranch(cwd, signal === undefined ? {} : { signal })) ?? record.branch
  const info = await inspectWorktree(cwd, signal)
  const status = await worktreeStatus(cwd, signal)

  if (pending !== null) {
    if (info.head === pending.oldHead) {
      // update-ref never happened: there is no ref/worktree drift. Drop the intent, refresh cache best-effort.
      await deps.manager.setPendingReconcile(repoId, null)
      const cacheProblem = await rebuildCache(deps, repoId, targetBranch, signal)
      await deps.manager.markRecovery(repoId, cacheProblem)
      return
    }
    if (info.head !== pending.newHead) {
      const message = `pending commit ${pending.newHead} is not current HEAD (${info.head ?? 'none'}); manual repair required; no files were overwritten`
      await deps.manager.markRecovery(repoId, message)
      throw new WikiError('WIKI_RECOVERY_CONFLICT', message)
    }
    if (info.cleanRelativeHead) {
      await finalizeSynced(deps, repoId, targetBranch, signal)
      return
    }
    const oldTree = await revisionTree(cwd, pending.oldHead, signal)
    const safeToMerge = info.indexTree !== undefined && oldTree !== undefined
      && info.indexTree === oldTree && !info.unstaged && info.untracked.length === 0
    if (safeToMerge) {
      const switched = await safeSwitchWorktree(cwd, pending.oldHead, pending.newHead, signal)
      if (switched.ok) {
        await finalizeSynced(deps, repoId, targetBranch, signal)
        return
      }
      const message = `worktree sync blocked (${switched.detail}); local changes were left untouched; resolve them manually and retry`
      await deps.manager.markRecovery(repoId, message)
      throw new WikiError('WIKI_RECOVERY_CONFLICT', message)
    }
    const summary = status.changes.slice(0, 5).join('; ') || 'worktree is not at the pending old commit'
    const message = `repository needs recovery; local worktree changes were not overwritten: ${summary}`
    await deps.manager.markRecovery(repoId, message)
    throw new WikiError('WIKI_RECOVERY_CONFLICT', `no files were overwritten; ${message}`)
  }

  // Recovery marker without a pending pair: only clear it when the worktree already matches HEAD.
  if (info.cleanRelativeHead) {
    const cacheProblem = await rebuildCache(deps, repoId, targetBranch, signal)
    await deps.manager.markRecovery(repoId, cacheProblem)
    return
  }
  const summary = status.changes.slice(0, 5).join('; ') || 'worktree is not at HEAD'
  throw new WikiError('WIKI_RECOVERY_CONFLICT', `no files were overwritten; repository has a recovery marker and local worktree changes: ${summary}`)
}

/**
 * Reconcile right after a successful update-ref. Never throws for a blocked
 * switch: the commit is durable, so the problem is recorded as recovery and
 * returned. A test hook may throw to simulate a crash (pending state remains).
 */
export async function finishCommitReconcile(
  deps: ReconcileDeps, repoId: string, branch: string, oldHead: string, newHead: string, signal?: AbortSignal,
  beforeWorktreeSync?: (info: { oldHead: string; newHead: string }) => Promise<void> | void,
): Promise<string | null> {
  const record = await deps.manager.requireRecord(repoId)
  if (beforeWorktreeSync !== undefined) await beforeWorktreeSync({ oldHead, newHead })
  let problem: string | null = null
  try {
    const switched = await safeSwitchWorktree(record.localPath, oldHead, newHead, signal)
    if (!switched.ok) problem = `worktree sync blocked (${switched.detail}); local changes were left untouched`
  } catch (error: unknown) {
    problem = `workspace sync failed: ${errorMessage(error)}; local changes were left untouched`
  }
  if (problem === null) {
    await deps.manager.setPendingReconcile(repoId, null)
    const cacheProblem = await rebuildCache(deps, repoId, branch, signal)
    await deps.manager.markRecovery(repoId, cacheProblem)
    return cacheProblem
  }
  await deps.manager.markRecovery(repoId, problem)
  return problem
}
