/**
 * Low-level Git repository reads and workspace reconciliation built on the
 * subprocess adapter. All ref names and paths go through argument arrays.
 * @module @trisetide/vicissitude-plume/repo/gitRepo
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { WikiError } from '../errors.ts'
import { gitText, runGit, type GitRunOptions } from './git.ts'

export interface RepoGitOptions extends Pick<GitRunOptions, 'env' | 'signal' | 'timeoutMs'> {
  cwd: string
}

/** Resolve HEAD to a commit, or undefined when the repository has no commit yet. */
export async function headCommit(cwd: string, options: Pick<RepoGitOptions, 'signal'> = {}): Promise<string | undefined> {
  const result = await runGit(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], {
    cwd, allowNonZero: true, ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  if (result.code !== 0) return undefined
  const head = result.stdout.toString('utf8').trim()
  return head === '' ? undefined : head
}

/** Current branch short name, or undefined for a detached HEAD / unborn branch. */
export async function currentBranch(cwd: string, options: Pick<RepoGitOptions, 'signal'> = {}): Promise<string | undefined> {
  const result = await runGit(['symbolic-ref', '--quiet', '--short', 'HEAD'], {
    cwd, allowNonZero: true, ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  if (result.code !== 0) return undefined
  const branch = result.stdout.toString('utf8').trim()
  return branch === '' ? undefined : branch
}

/** Local branch names under refs/heads, sorted. Never includes a remote ref or a revision. */
export async function listLocalBranches(cwd: string, signal?: AbortSignal): Promise<string[]> {
  const result = await runGit(['for-each-ref', '--format=%(refname)', 'refs/heads'], {
    cwd, ...(signal === undefined ? {} : { signal }),
  })
  return result.stdout.toString('utf8').split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('refs/heads/'))
    .map(line => line.slice('refs/heads/'.length))
    .filter(line => line !== '')
    .sort()
}

/** Resolve exactly refs/heads/<branch> to its commit, or undefined when that branch does not exist. */
export async function branchCommit(cwd: string, branch: string, signal?: AbortSignal): Promise<string | undefined> {
  const result = await runGit(['show-ref', '--verify', '--hash', `refs/heads/${branch}`], {
    cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }),
  })
  if (result.code !== 0) return undefined
  const oid = result.stdout.toString('utf8').trim()
  return oid === '' ? undefined : oid
}

/** Resolve origin's tracking ref for one branch to its commit, or undefined when it does not exist yet. */
export async function remoteBranchCommit(cwd: string, branch: string, signal?: AbortSignal): Promise<string | undefined> {
  const result = await runGit(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`], {
    cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }),
  })
  if (result.code !== 0) return undefined
  const oid = result.stdout.toString('utf8').trim()
  return oid === '' ? undefined : oid
}

/** Whether one commit is a (non-strict) ancestor of another. */
export async function isAncestor(cwd: string, ancestor: string, descendant: string, signal?: AbortSignal): Promise<boolean> {
  const result = await runGit(['merge-base', '--is-ancestor', ancestor, descendant], {
    cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }),
  })
  if (result.code === 0) return true
  if (result.code === 1) return false
  throw new WikiError('WIKI_GIT_FAILED', `git merge-base --is-ancestor failed: ${(result.stderr || result.stdout.toString('utf8')).trim()}`)
}

/** Count commits reachable from `to` but not from `from`. */
export async function commitsBetween(cwd: string, from: string, to: string, signal?: AbortSignal): Promise<number> {
  const count = await gitText(['rev-list', '--count', `${from}..${to}`], {
    cwd, ...(signal === undefined ? {} : { signal }),
  })
  return Number(count) || 0
}

/** Whether the working tree (including untracked non-ignored files) is clean. */
export async function worktreeStatus(cwd: string, signal?: AbortSignal): Promise<{ clean: boolean; changes: string[] }> {
  const current = await headCommit(cwd, signal === undefined ? {} : { signal })
  if (current === undefined) return { clean: false, changes: ['no HEAD commit'] }
  const result = await runGit(['status', '--porcelain=v1', '--untracked-files=all'], {
    cwd, ...(signal === undefined ? {} : { signal }),
  })
  const text = result.stdout.toString('utf8')
  const changes = text.split('\n').map(line => line.trimEnd()).filter(line => line !== '')
  return { clean: changes.length === 0, changes }
}

export interface TreeEntry {
  readonly mode: string
  readonly type: string
  readonly oid: string
  readonly path: string
}

/** List tracked entries under the given paths at one revision. */
export async function listTree(cwd: string, ref: string, paths: readonly string[], signal?: AbortSignal): Promise<TreeEntry[]> {
  const args = ['ls-tree', '-r', '-z', ref, '--', ...paths]
  const result = await runGit(args, { cwd, ...(signal === undefined ? {} : { signal }) })
  const entries: TreeEntry[] = []
  for (const record of result.stdout.toString('utf8').split('\0')) {
    if (record === '') continue
    const tab = record.indexOf('\t')
    if (tab === -1) continue
    const [mode = '', type = '', oid = ''] = record.slice(0, tab).split(' ')
    entries.push({ mode, type, oid, path: record.slice(tab + 1) })
  }
  return entries
}

/** Read one git object's raw bytes. */
export async function readObject(cwd: string, oid: string, signal?: AbortSignal): Promise<Buffer> {
  const result = await runGit(['cat-file', 'blob', oid], {
    cwd, timeoutMs: 120_000, ...(signal === undefined ? {} : { signal }),
  })
  return result.stdout
}

/** Batch-read blobs in one git subprocess. Missing objects are omitted from the map. */
export async function readBlobs(cwd: string, oids: readonly string[], signal?: AbortSignal): Promise<Map<string, Buffer>> {
  const unique = [...new Set(oids)]
  const result = new Map<string, Buffer>()
  if (unique.length === 0) return result
  const output = await runGit(['cat-file', '--batch'], {
    cwd, input: `${unique.join('\n')}\n`, timeoutMs: 120_000, ...(signal === undefined ? {} : { signal }),
  })
  const buffer = output.stdout
  let position = 0
  while (position < buffer.length) {
    const newline = buffer.indexOf(10, position)
    if (newline === -1) break
    const header = buffer.subarray(position, newline).toString('utf8')
    position = newline + 1
    const parts = header.split(' ')
    if (parts.length >= 3 && parts[1] !== 'missing') {
      const oid = parts[0] ?? ''
      const size = Number(parts[2])
      if (!Number.isFinite(size) || size < 0 || position + size > buffer.length) break
      result.set(oid, Buffer.from(buffer.subarray(position, position + size)))
      position += size + 1
    }
  }
  return result
}

export interface CommitInfo {
  readonly commit: string
  readonly parents: readonly string[]
  readonly timestamp: number
  readonly isoTime: string
  readonly authorName: string
  readonly authorEmail: string
  readonly message: string
}

/** Read commit metadata and the full message. */
export async function commitInfo(cwd: string, commit: string, signal?: AbortSignal): Promise<CommitInfo> {
  const output = await runGit([
    'show', '-s', '--format=%H%x00%P%x00%ct%x00%cI%x00%an%x00%ae%x00%B', commit,
  ], { cwd, ...(signal === undefined ? {} : { signal }) })
  const text = output.stdout.toString('utf8').replace(/\n$/, '')
  const parts = text.split('\0')
  const [hash = commit, parentsRaw = '', timestampRaw = '0', isoTime = '', authorName = '', authorEmail = '', message = ''] = parts
  return {
    commit: hash,
    parents: parentsRaw.trim() === '' ? [] : parentsRaw.trim().split(/\s+/),
    timestamp: Number(timestampRaw) || 0,
    isoTime,
    authorName,
    authorEmail,
    message,
  }
}

export interface TrailerSet {
  readonly actorSession: string | null
  readonly idempotencyKey: string | null
  readonly requestFingerprint: string | null
  readonly targetBranch: string | null
}

/** Parse the plugin's trailers from the last paragraph of a commit message. */
export function parseTrailers(message: string): TrailerSet {
  const lines = message.replace(/\r\n/g, '\n').split('\n')
  while (lines.length > 0 && (lines[lines.length - 1] ?? '').trim() === '') lines.pop()
  const trailers: Record<string, string> = {}
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index] ?? ''
    if (line.trim() === '') break
    const colon = line.indexOf(':')
    if (colon <= 0) break
    const key = line.slice(0, colon).trim()
    if (key !== 'Actor-Session' && key !== 'Idempotency-Key' && key !== 'Request-Fingerprint' && key !== 'Target-Branch') break
    trailers[key] = line.slice(colon + 1).trim()
  }
  return {
    actorSession: trailers['Actor-Session'] ?? null,
    idempotencyKey: trailers['Idempotency-Key'] ?? null,
    requestFingerprint: trailers['Request-Fingerprint'] ?? null,
    targetBranch: trailers['Target-Branch'] ?? null,
  }
}

/** Whether a path is currently tracked at HEAD. */
export async function statInTree(cwd: string, ref: string, path: string, signal?: AbortSignal): Promise<TreeEntry | undefined> {
  const entries = await listTree(cwd, ref, [path], signal)
  return entries.find(entry => entry.path === path)
}

/** Append .cache/ to .git/info/exclude so derived cache files never dirty the worktree. */
export async function ensureCacheExcluded(cwd: string): Promise<void> {
  const excludeFile = join(cwd, '.git', 'info', 'exclude')
  let existing = ''
  try { existing = await readFile(excludeFile, 'utf8') } catch { existing = '' }
  const lines = existing.split(/\r?\n/).map(line => line.trim())
  if (lines.includes('.cache/') || lines.includes('.cache')) return
  await mkdir(dirname(excludeFile), { recursive: true })
  const suffix = existing === '' || existing.endsWith('\n') ? '' : '\n'
  await writeFile(excludeFile, `${existing}${suffix}.cache/\n`, { encoding: 'utf8' })
}

/** Resolve the tree object id of a commit-ish. */
export async function revisionTree(cwd: string, ref: string, signal?: AbortSignal): Promise<string | undefined> {
  const result = await runGit(['rev-parse', '--verify', '--quiet', `${ref}^{tree}`], {
    cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }),
  })
  if (result.code !== 0) return undefined
  const value = result.stdout.toString('utf8').trim()
  return value === '' ? undefined : value
}

/** Write the current real index as a tree object (no ref changes). */
export async function indexTree(cwd: string, signal?: AbortSignal): Promise<string | undefined> {
  const result = await runGit(['write-tree'], {
    cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }),
  })
  if (result.code !== 0) return undefined
  const value = result.stdout.toString('utf8').trim()
  return value === '' ? undefined : value
}

/** Whether the worktree has unstaged changes against the index. */
export async function hasUnstagedChanges(cwd: string, signal?: AbortSignal): Promise<boolean> {
  const result = await runGit(['diff', '--quiet'], { cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }) })
  return result.code !== 0
}

/** Untracked non-ignored files in the worktree. */
export async function untrackedFiles(cwd: string, signal?: AbortSignal): Promise<string[]> {
  const result = await runGit(['ls-files', '--others', '--exclude-standard'], { cwd, ...(signal === undefined ? {} : { signal }) })
  return result.stdout.toString('utf8').split('\n').map(line => line.trim()).filter(line => line !== '')
}

/**
 * Safely advance the real index and worktree between two commits with Git's
 * two-way merge. Unlike checkout-index --force, git refuses and leaves every file
 * untouched when a local modification conflicts with the switch.
 */
export async function safeSwitchWorktree(cwd: string, oldHead: string, newHead: string, signal?: AbortSignal): Promise<{ ok: boolean; detail: string }> {
  const result = await runGit(['read-tree', '-m', '-u', oldHead, newHead], {
    cwd, allowNonZero: true, timeoutMs: 120_000, ...(signal === undefined ? {} : { signal }),
  })
  if (result.code === 0) return { ok: true, detail: '' }
  return { ok: false, detail: (result.stderr || result.stdout.toString('utf8')).trim() || 'git read-tree failed' }
}
/** Count commits on one local branch not on its remote tracking branch, or all commits when none is tracked. */
export async function commitsAhead(cwd: string, branch: string, hasRemote: boolean, signal?: AbortSignal): Promise<number> {
  if (!hasRemote) return 0
  const localRef = `refs/heads/${branch}`
  const tracking = `refs/remotes/origin/${branch}`
  const check = await runGit(['rev-parse', '--verify', '--quiet', tracking], { cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }) })
  if (check.code === 0) {
    const count = await gitText(['rev-list', '--count', `${tracking}..${localRef}`], { cwd, ...(signal === undefined ? {} : { signal }) })
    return Number(count) || 0
  }
  const count = await gitText(['rev-list', '--count', localRef], { cwd, ...(signal === undefined ? {} : { signal }) })
  return Number(count) || 0
}

/** Run a git command and report non-zero as a WikiError with a specific code. */
export async function gitOrThrow(args: readonly string[], options: RepoGitOptions, message?: string, code: 'WIKI_GIT_FAILED' | 'WIKI_AUTH_FAILED' = 'WIKI_GIT_FAILED'): Promise<string> {
  try {
    return await gitText(args, options)
  } catch (error: unknown) {
    if (error instanceof WikiError) throw error
    throw new WikiError(code, message ?? 'git operation failed')
  }
}
