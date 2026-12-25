/**
 * Multi-repository registry: local/remote initialization, validation, status
 * views, edits, deletion (files kept), and non-force push synchronization.
 * @module @trisetide/vicissitude-plume/repo/manager
 */
import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { realpath } from 'node:fs/promises';
import { WikiError, errorCode, errorMessage } from "../errors.js";
import { nowIso } from "../state.js";
import { defaultRepositoryPrompt, mergeRepositoryPrompt } from "../prompt.js";
import { RepoGit } from "./exec.js";
import { redactLocation, redactText, runGit, classifyGitFailure } from "./git.js";
import { branchCommit, commitsAhead, currentBranch, ensureCacheExcluded, headCommit, listLocalBranches, listTree, readBlobs, worktreeStatus, } from "./gitRepo.js";
import { branchNotFoundError, validateBranchName } from "./branches.js";
import { assertCompatibleWiki, ensureGitignoreCacheRule, validateWikiRevision, writeInitialWikiFiles } from "./init.js";
const REMOTE_SCHEME = /^(?:https?|ssh|git|file):\/\//i;
const SCP_REMOTE = /^[^@\s/\\]+@[^:\s/\\]+:.+$/;
function comparablePath(value) {
    const trimmed = value.replace(/[\\/]+$/, '');
    return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}
/**
 * Whether cwd itself is the top-level worktree of a Git repository. Plain
 * `rev-parse --git-dir` also succeeds in a subdirectory of an unrelated parent
 * repository, which would make this plugin read and write that parent's refs.
 */
async function isGitWorkTreeRoot(cwd) {
    const result = await runGit(['rev-parse', '--show-toplevel'], { cwd, allowNonZero: true });
    if (result.code !== 0)
        return false;
    const top = result.stdout.toString('utf8').trim();
    if (top === '')
        return false;
    const [topReal, cwdReal] = await Promise.all([
        realpath(top).catch(() => resolvePath(top)),
        realpath(cwd).catch(() => resolvePath(cwd)),
    ]);
    return comparablePath(topReal) === comparablePath(cwdReal);
}
/** Whether a location string denotes a remote (or URL) rather than a local path. */
export function isRemoteLocation(location) {
    const value = location.trim();
    return REMOTE_SCHEME.test(value) || SCP_REMOTE.test(value);
}
function assertSafeRemote(location) {
    if (REMOTE_SCHEME.test(location)) {
        try {
            const url = new URL(location);
            if (url.password !== '') {
                throw new WikiError('WIKI_CREDENTIAL_IN_URL', 'do not put a password in the repository URL; create a Git credential entry instead');
            }
        }
        catch (error) {
            if (error instanceof WikiError)
                throw error;
        }
    }
}
/** Only genuine non-fast-forward / remote-ahead rejections count as divergence. */
export function isDivergedPushFailure(stderr) {
    const lower = stderr.toLowerCase();
    return lower.includes('non-fast-forward')
        || lower.includes('fetch first')
        || lower.includes('updates were rejected because the remote contains work that you do not have')
        || lower.includes('the tip of your current branch is behind')
        || lower.includes('tip of your current branch is behind');
}
const EMPTY_SYNC = {
    state: 'idle', lastError: null, lastErrorCode: null, lastAttemptAt: null, commitsAhead: 0,
};
/** Sync state of one branch: the default branch lives in the legacy `sync` field. */
export function syncForBranch(record, branch) {
    if (branch === record.branch)
        return record.sync;
    return record.branchSync?.[branch] ?? EMPTY_SYNC;
}
export class RepoManager {
    deps;
    reposDir;
    constructor(deps) {
        this.deps = deps;
        this.reposDir = join(deps.stateDir, 'repos');
    }
    /** Absolute plugin state directory. */
    get stateDir() {
        return this.deps.stateDir;
    }
    gitFor(repo) {
        return new RepoGit({ credentials: this.deps.credentials, askpass: this.deps.askpass }, repo);
    }
    /** Bound Git runner (stored credential + askpass) for one configured repository. */
    async gitForRepo(repoId) {
        return this.gitFor(await this.requireRecord(repoId));
    }
    async validateBranch(branch) {
        return await validateBranchName(this.deps.stateDir, branch);
    }
    async assertCredentialExists(credentialRef) {
        if (credentialRef === null)
            return;
        const state = await this.deps.store.read();
        if (!state.credentials.some(entry => entry.credentialId === credentialRef)) {
            throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialRef}`);
        }
    }
    async hasOrigin(repo) {
        try {
            const result = await this.gitFor(repo).run(['remote', 'get-url', 'origin'], { allowNonZero: true });
            return result.code === 0 && result.stdout.toString('utf8').trim() !== '';
        }
        catch {
            return false;
        }
    }
    /** Fresh live view of one repository; never throws for a missing worktree. */
    async view(repo) {
        const base = {
            ...repo,
            recovery: repo.recovery ?? null,
            pendingReconcile: repo.pendingReconcile ?? null,
            location: redactLocation(repo.location),
            locationDisplay: redactLocation(repo.location),
        };
        let view = {
            ...base,
            availableBranches: [],
            initialized: false,
            currentBranch: null,
            head: null,
            dirty: false,
            ready: false,
            status: 'unavailable',
            lastError: repo.sync.lastError,
            commitsAhead: repo.sync.commitsAhead,
        };
        try {
            await access(repo.localPath, constants.R_OK);
            const fileStat = await stat(repo.localPath);
            if (!fileStat.isDirectory()) {
                return { ...view, status: 'error', lastError: 'repository path is not a directory' };
            }
            const head = await headCommit(repo.localPath);
            const branch = await currentBranch(repo.localPath);
            const availableBranches = await listLocalBranches(repo.localPath);
            if (head === undefined) {
                const fallbackStatus = repo.sync.lastErrorCode === 'WIKI_AUTH_FAILED'
                    ? 'needs-auth'
                    : repo.sync.state === 'diverged' ? 'diverged' : repo.sync.state === 'pending' ? 'sync-pending' : 'error';
                return {
                    ...view,
                    currentBranch: branch ?? null,
                    availableBranches,
                    status: fallbackStatus,
                    lastError: repo.sync.lastError ?? 'repository has no HEAD commit',
                };
            }
            const validation = await validateWikiRevision(repo.localPath, head);
            const initialized = validation.ok;
            const worktree = await worktreeStatus(repo.localPath);
            const hasOrigin = await this.hasOrigin(repo);
            const ahead = await commitsAhead(repo.localPath, repo.branch, hasOrigin);
            let status;
            if (!initialized)
                status = 'error';
            else if (repo.sync.lastErrorCode === 'WIKI_AUTH_FAILED')
                status = 'needs-auth';
            else if (repo.sync.state === 'diverged' || repo.sync.lastErrorCode === 'WIKI_REMOTE_DIVERGED')
                status = 'diverged';
            else if (repo.sync.state === 'pending')
                status = 'sync-pending';
            else if (repo.sync.state === 'failed')
                status = 'sync-failed';
            else
                status = 'ready';
            const lastError = !initialized
                ? (validation.ok ? null : validation.error)
                : repo.sync.lastError;
            view = {
                ...view,
                availableBranches,
                initialized,
                currentBranch: branch ?? null,
                head,
                dirty: !worktree.clean,
                ready: initialized,
                status,
                lastError,
                commitsAhead: ahead,
            };
            return view;
        }
        catch (error) {
            return { ...view, status: 'error', lastError: redactText(errorMessage(error)) };
        }
    }
    async listViews() {
        const state = await this.deps.store.read();
        return await Promise.all(state.repositories.map(repo => this.view(repo)));
    }
    async getRecord(repoId) {
        const state = await this.deps.store.read();
        return state.repositories.find(repo => repo.repoId === repoId);
    }
    async requireRecord(repoId) {
        const record = await this.getRecord(repoId);
        if (record === undefined)
            throw new WikiError('WIKI_REPO_UNAVAILABLE', `Wiki repository is unavailable: ${repoId}`);
        return record;
    }
    async nextRepoId() {
        return `repo_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    }
    async validateInputBasics(input) {
        const name = input.name.trim();
        if (name === '')
            throw new WikiError('WIKI_INVALID_INPUT', 'repository name is required');
        const location = input.location.trim();
        if (location === '')
            throw new WikiError('WIKI_INVALID_LOCATION', 'repository location is required');
        if (isRemoteLocation(location))
            assertSafeRemote(location);
        const credentialRef = input.credentialRef === undefined || input.credentialRef === null || input.credentialRef === ''
            ? null : input.credentialRef;
        await this.assertCredentialExists(credentialRef);
        const branch = input.branch === undefined || input.branch.trim() === '' ? undefined : await this.validateBranch(input.branch);
        return { name, location, credentialRef, autoPush: input.autoPush !== false, branch };
    }
    /** Add a local or remote Wiki repository (initialize when safe). */
    async addRepository(input) {
        const basics = await this.validateInputBasics(input);
        const repoId = await this.nextRepoId();
        const remote = isRemoteLocation(basics.location);
        if (remote)
            return await this.addRemote(repoId, basics);
        return await this.addLocal(repoId, basics);
    }
    async addLocal(repoId, basics) {
        let localPath = resolvePath(basics.location);
        let created = false;
        let exists = true;
        try {
            await stat(localPath);
        }
        catch {
            exists = false;
        }
        if (!exists) {
            await mkdir(localPath, { recursive: true });
            created = true;
        }
        try {
            const info = await stat(localPath);
            if (!info.isDirectory())
                throw new WikiError('WIKI_INVALID_LOCATION', 'local repository path must be a directory');
            localPath = await realpath(localPath).catch(() => localPath);
            const isGit = await isGitWorkTreeRoot(localPath);
            let initializedNow = false;
            let head;
            let branch;
            if (isGit) {
                head = await headCommit(localPath);
                if (head === undefined) {
                    const entries = await readdir(localPath);
                    const nonGit = entries.filter(entry => entry !== '.git');
                    if (nonGit.length > 0) {
                        throw new WikiError('WIKI_REPO_NOT_COMPATIBLE', 'directory has files but no commit; refusing to auto-initialize a non-Wiki directory');
                    }
                    branch = basics.branch ?? 'main';
                    await runGit(['init', '-b', branch], { cwd: localPath });
                    initializedNow = true;
                }
                else {
                    await assertCompatibleWiki(localPath, head);
                    branch = basics.branch ?? (await currentBranch(localPath)) ?? 'main';
                }
            }
            else {
                const entries = await readdir(localPath);
                if (entries.length > 0) {
                    throw new WikiError('WIKI_REPO_NOT_COMPATIBLE', 'directory is not empty and not an initialized LLM Wiki; refusing to auto-initialize');
                }
                branch = basics.branch ?? 'main';
                await runGit(['init', '-b', branch], { cwd: localPath });
                initializedNow = true;
            }
            if (initializedNow) {
                await writeInitialWikiFiles(localPath);
                await runGit(['add', '-A'], { cwd: localPath });
                await commitInitial(localPath);
                head = await headCommit(localPath);
            }
            if (head !== undefined)
                await ensureGitignoreCacheRule(localPath);
            await ensureCacheExcluded(localPath);
            const now = nowIso();
            const record = {
                repoId, name: basics.name, kind: 'local', location: localPath, localPath, branch,
                legacyFingerprintBranch: branch,
                credentialRef: basics.credentialRef, autoPush: basics.autoPush, formatVersion: 1,
                createdAt: now, updatedAt: now, recovery: null, pendingReconcile: null, sync: { ...EMPTY_SYNC }, branchSync: {},
                prompt: defaultRepositoryPrompt(),
            };
            await this.deps.store.mutate((draft) => { draft.repositories.push(record); });
            void created;
            return await this.view(record);
        }
        catch (error) {
            if (created) {
                // A directory created by this call holds no user data; leave it only if usable.
            }
            throw error;
        }
    }
    async addRemote(repoId, basics) {
        let branch = basics.branch ?? 'main';
        const localPath = join(this.reposDir, repoId);
        const now = nowIso();
        let record = {
            repoId, name: basics.name, kind: 'remote', location: basics.location, localPath, branch,
            legacyFingerprintBranch: branch,
            credentialRef: basics.credentialRef, autoPush: basics.autoPush, formatVersion: 1,
            createdAt: now, updatedAt: now, recovery: null, pendingReconcile: null, sync: { ...EMPTY_SYNC }, branchSync: {},
            prompt: defaultRepositoryPrompt(),
        };
        const runner = this.gitFor(record);
        let registered = false;
        try {
            await mkdir(localPath, { recursive: true });
            if (!(await isGitWorkTreeRoot(localPath)))
                await runGit(['init', '-b', branch], { cwd: localPath });
            const remoteCheck = await runner.run(['remote', 'get-url', 'origin'], { allowNonZero: true });
            if (remoteCheck.code !== 0)
                await runGit(['remote', 'add', 'origin', basics.location], { cwd: localPath });
            const refs = await runner.run(['ls-remote', 'origin'], { timeoutMs: 120_000 });
            const refLines = refs.stdout.toString('utf8').split('\n').map(line => line.trim()).filter(line => line !== '');
            if (refLines.length === 0) {
                await writeInitialWikiFiles(localPath);
                await runGit(['add', '-A'], { cwd: localPath });
                await commitInitial(localPath);
            }
            else {
                const heads = refLines.map(line => line.split('\t')[1] ?? '').filter(name => name.startsWith('refs/heads/')).map(name => name.slice('refs/heads/'.length));
                if (basics.branch === undefined) {
                    let candidate;
                    const symref = await runner.run(['ls-remote', '--symref', 'origin', 'HEAD'], { allowNonZero: true, timeoutMs: 120_000 });
                    const symLine = symref.stdout.toString('utf8').split('\n').map(line => line.trim()).find(line => line.startsWith('ref: refs/heads/') && line.endsWith('\tHEAD'));
                    const symBranch = symLine?.slice('ref: refs/heads/'.length, symLine.indexOf('\tHEAD'));
                    if (symBranch !== undefined && heads.includes(symBranch))
                        candidate = symBranch;
                    if (candidate === undefined && heads.includes('main'))
                        candidate = 'main';
                    if (candidate === undefined && heads.includes('master'))
                        candidate = 'master';
                    if (candidate === undefined && heads.length === 1)
                        candidate = heads[0];
                    if (candidate === undefined) {
                        throw new WikiError('WIKI_BRANCH_MISMATCH', `remote has no unambiguous default branch; specify one of: ${heads.join(', ') || '(none)'}`);
                    }
                    branch = candidate;
                    record = { ...record, branch, legacyFingerprintBranch: branch };
                }
                const branchRef = `refs/heads/${branch}`;
                if (!heads.includes(branch)) {
                    throw new WikiError('WIKI_BRANCH_MISMATCH', `remote has no branch ${branch}${heads.length > 0 ? `; available: ${heads.join(', ')}` : ''}`);
                }
                await runner.run(['fetch', '--no-tags', 'origin', `${branchRef}:refs/remotes/origin/${branch}`], { timeoutMs: 120_000 });
                const fetchedRef = `refs/remotes/origin/${branch}`;
                const validation = await validateWikiRevision(localPath, fetchedRef);
                if (!validation.ok) {
                    throw new WikiError('WIKI_REPO_NOT_COMPATIBLE', `remote repository is not an LLM Wiki: ${validation.error}`);
                }
                await runner.run(['checkout', '-B', branch, fetchedRef], { timeoutMs: 120_000 });
                await runner.run(['branch', '--set-upstream-to', `origin/${branch}`, branch], { allowNonZero: true });
            }
            await ensureGitignoreCacheRule(localPath);
            await ensureCacheExcluded(localPath);
            await this.deps.store.mutate((draft) => { draft.repositories.push(record); });
            registered = true;
            if (refLines.length === 0) {
                await this.recordPending(repoId, 1);
                if (record.autoPush)
                    await this.pushNow(repoId);
            }
            return await this.view(await this.requireRecord(repoId));
        }
        catch (error) {
            if (!registered) {
                await rm(localPath, { recursive: true, force: true }).catch(() => undefined);
            }
            throw error;
        }
    }
    async recordPending(repoId, aheadHint) {
        await this.deps.store.mutate((draft) => {
            const index = draft.repositories.findIndex(repo => repo.repoId === repoId);
            if (index === -1)
                return;
            const record = draft.repositories[index];
            draft.repositories[index] = {
                ...record,
                updatedAt: nowIso(),
                sync: {
                    state: 'pending', lastError: null, lastErrorCode: null, lastAttemptAt: null,
                    commitsAhead: aheadHint ?? record.sync.commitsAhead,
                },
            };
        });
    }
    /** Update an existing repository's editable configuration. */
    async updateRepository(repoId, patch) {
        await this.requireRecord(repoId);
        if (patch.name !== undefined && patch.name.trim() === '')
            throw new WikiError('WIKI_INVALID_INPUT', 'repository name is required');
        let branch;
        if (patch.branch !== undefined)
            branch = await this.validateBranch(patch.branch);
        if (patch.credentialRef !== undefined)
            await this.assertCredentialExists(patch.credentialRef === '' ? null : patch.credentialRef);
        await this.deps.store.mutate((draft) => {
            const index = draft.repositories.findIndex(repo => repo.repoId === repoId);
            if (index === -1)
                throw new WikiError('WIKI_REPO_UNAVAILABLE', `Wiki repository is unavailable: ${repoId}`);
            const current = draft.repositories[index];
            let prompt = current.prompt;
            if (patch.prompt !== undefined) {
                const validated = mergeRepositoryPrompt(current.prompt, patch.prompt);
                if (!validated.ok)
                    throw new WikiError('WIKI_INVALID_INPUT', validated.message);
                prompt = validated.prompt;
            }
            let sync = current.sync;
            let branchSync = current.branchSync ?? {};
            if (branch !== undefined && branch !== current.branch) {
                // Re-key the per-branch sync map so the old default branch state is not lost.
                const carried = { ...branchSync, [current.branch]: current.sync };
                delete carried[branch];
                sync = branchSync[branch] ?? { ...EMPTY_SYNC };
                branchSync = carried;
            }
            const next = {
                ...current,
                ...(patch.name === undefined ? {} : { name: patch.name.trim() }),
                ...(branch === undefined ? {} : { branch }),
                ...(patch.credentialRef === undefined ? {} : { credentialRef: patch.credentialRef === '' ? null : patch.credentialRef }),
                ...(patch.autoPush === undefined ? {} : { autoPush: patch.autoPush }),
                ...(branch === undefined ? {} : { sync, branchSync }),
                prompt,
                updatedAt: nowIso(),
            };
            if (patch.location !== undefined && patch.location.trim() !== current.location) {
                throw new WikiError('WIKI_INVALID_OPERATION', 'changing a repository location is not supported; remove and re-add it instead');
            }
            draft.repositories[index] = next;
        });
        return await this.view(await this.requireRecord(repoId));
    }
    /** Remember the pending ok/next ref pair across the update-ref window. */
    async setPendingReconcile(repoId, pending) {
        await this.deps.store.mutate((draft) => {
            const index = draft.repositories.findIndex(repo => repo.repoId === repoId);
            if (index === -1)
                return;
            draft.repositories[index] = { ...draft.repositories[index], pendingReconcile: pending };
        });
    }
    /** Record or clear a post-commit workspace/cache reconciliation warning. */
    async markRecovery(repoId, message) {
        await this.deps.store.mutate((draft) => {
            const index = draft.repositories.findIndex(repo => repo.repoId === repoId);
            if (index === -1)
                return;
            draft.repositories[index] = { ...draft.repositories[index], recovery: message, updatedAt: nowIso() };
        });
    }
    /** Remove repository configuration while keeping all files and bindings. */
    async removeRepository(repoId) {
        await this.deps.store.mutate((draft) => {
            const before = draft.repositories.length;
            draft.repositories = draft.repositories.filter(repo => repo.repoId !== repoId);
            if (draft.repositories.length === before)
                throw new WikiError('WIKI_REPO_UNAVAILABLE', `Wiki repository is unavailable: ${repoId}`);
        });
    }
    /** Persist one branch's sync state; the default branch keeps using `record.sync`. */
    async setBranchSync(repoId, branch, sync) {
        await this.deps.store.mutate((draft) => {
            const index = draft.repositories.findIndex(repo => repo.repoId === repoId);
            if (index === -1)
                return;
            const current = draft.repositories[index];
            if (branch === current.branch) {
                draft.repositories[index] = { ...current, updatedAt: nowIso(), sync };
                return;
            }
            const branchSync = { ...(current.branchSync ?? {}) };
            if (sync.state === 'idle' && sync.lastError === null && sync.lastErrorCode === null)
                delete branchSync[branch];
            else
                branchSync[branch] = sync;
            draft.repositories[index] = { ...current, updatedAt: nowIso(), branchSync };
        });
    }
    /** After a successful commit: mark pending, maybe auto-push, never throw for push failure. */
    async afterCommit(repoId, branch, signal) {
        const record = await this.requireRecord(repoId);
        const hasOrigin = await this.hasOrigin(record);
        if (!hasOrigin) {
            await this.setBranchSync(repoId, branch, { ...EMPTY_SYNC });
            return { ...EMPTY_SYNC };
        }
        const ahead = await commitsAhead(record.localPath, branch, true, signal);
        await this.setBranchSync(repoId, branch, { state: 'pending', lastError: null, lastErrorCode: null, lastAttemptAt: null, commitsAhead: ahead });
        if (!record.autoPush)
            return syncForBranch(await this.requireRecord(repoId), branch);
        try {
            await this.pushNow(repoId, branch, signal);
        }
        catch (error) {
            // pushNow records its own failure; a store failure must not turn a commit into a failure.
            void error;
        }
        return syncForBranch(await this.requireRecord(repoId), branch);
    }
    /** Push one local branch to its same-named remote branch without force. Records per-branch state. */
    async pushNow(repoId, branch, signal) {
        const record = await this.requireRecord(repoId);
        const target = branch === undefined ? record.branch : await validateBranchName(record.localPath, branch, signal);
        const availableBranches = await listLocalBranches(record.localPath, signal);
        const localHead = await branchCommit(record.localPath, target, signal);
        if (localHead === undefined)
            throw branchNotFoundError(target, record.branch, availableBranches);
        if (!(await this.hasOrigin(record))) {
            const idle = { ...EMPTY_SYNC };
            await this.setBranchSync(repoId, target, idle);
            return idle;
        }
        const attemptAt = nowIso();
        const runner = this.gitFor(record);
        let next;
        try {
            const result = await runner.run(['push', 'origin', `refs/heads/${target}:refs/heads/${target}`], {
                timeoutMs: 120_000, allowNonZero: true,
                ...(signal === undefined ? {} : { signal }),
            });
            if (result.code === 0) {
                await runner.run(['update-ref', `refs/remotes/origin/${target}`, localHead], { allowNonZero: true });
                next = { state: 'synced', lastError: null, lastErrorCode: null, lastAttemptAt: attemptAt, commitsAhead: 0 };
            }
            else {
                const stderr = result.stderr;
                const diverged = isDivergedPushFailure(stderr);
                const code = diverged ? 'WIKI_REMOTE_DIVERGED' : classifyGitFailure(stderr);
                const message = diverged
                    ? `remote branch ${target} moved or diverged before the push; automatic merge, rebase, and force-push are disabled — automatic fast-forward happens before the next commit or retry, otherwise reconcile manually`
                    : `push failed: ${redactText(stderr.trim() || `exit code ${String(result.code)}`)}`;
                next = {
                    state: diverged ? 'diverged' : 'pending',
                    lastError: message,
                    lastErrorCode: code,
                    lastAttemptAt: attemptAt,
                    commitsAhead: await commitsAhead(record.localPath, target, true, signal).catch(() => syncForBranch(record, target).commitsAhead),
                };
            }
        }
        catch (error) {
            next = {
                state: 'pending',
                lastError: redactText(errorMessage(error)),
                lastErrorCode: errorCode(error),
                lastAttemptAt: attemptAt,
                commitsAhead: syncForBranch(record, target).commitsAhead,
            };
        }
        await this.setBranchSync(repoId, target, next);
        return next;
    }
    /** Push one branch without force (default branch by default); callers fetch and fast-forward first. */
    async retrySync(repoId, branch) {
        const record = await this.requireRecord(repoId);
        const target = branch === undefined ? record.branch : await validateBranchName(record.localPath, branch);
        const availableBranches = await listLocalBranches(record.localPath);
        if ((await branchCommit(record.localPath, target)) === undefined) {
            throw branchNotFoundError(target, record.branch, availableBranches);
        }
        if (!(await this.hasOrigin(record))) {
            throw new WikiError('WIKI_INVALID_OPERATION', 'repository has no origin remote to sync with');
        }
        await this.pushNow(repoId, target);
        return await this.view(await this.requireRecord(repoId));
    }
    /** Test reachability of a remote (or validity of a local path) without changing state. */
    async testConnection(input) {
        try {
            const location = input.location.trim();
            if (location === '')
                return { ok: false, message: 'location is required', code: 'WIKI_INVALID_LOCATION' };
            const credentialRef = input.credentialRef === undefined || input.credentialRef === null || input.credentialRef === '' ? null : input.credentialRef;
            await this.assertCredentialExists(credentialRef);
            if (!isRemoteLocation(location)) {
                const path = resolvePath(location);
                const entries = await readdir(path);
                void entries;
                return { ok: true, message: 'local path is readable' };
            }
            assertSafeRemote(location);
            const secret = await this.deps.credentials.secretFor(credentialRef);
            const env = secret === undefined ? {} : await this.deps.askpass.env(secret);
            const prefix = secret === undefined ? [] : ['-c', 'credential.helper='];
            const result = await runGit([...prefix, 'ls-remote', location], {
                cwd: this.deps.stateDir, env, timeoutMs: 60_000, allowNonZero: true,
            });
            if (result.code === 0) {
                const count = result.stdout.toString('utf8').split('\n').filter(line => line.trim() !== '').length;
                return { ok: true, message: `remote reachable (${String(count)} refs)` };
            }
            const stderr = result.stderr;
            return { ok: false, message: redactText(stderr.trim() || `git ls-remote failed with exit code ${String(result.code)}`), code: classifyGitFailure(stderr) };
        }
        catch (error) {
            return { ok: false, message: redactText(errorMessage(error)), code: errorCode(error) };
        }
    }
    /** Test the repository's own stored location and credential. */
    async testRepository(repoId) {
        const record = await this.requireRecord(repoId);
        return await this.testConnection({ location: record.location, credentialRef: record.credentialRef });
    }
    /** List tracked facts needed by the Wiki service. */
    async trackedFiles(repoId, ref, paths) {
        const record = await this.requireRecord(repoId);
        return (await listTree(record.localPath, ref, paths)).map(entry => ({ path: entry.path, oid: entry.oid }));
    }
    async readBlobs(repoId, oids) {
        const record = await this.requireRecord(repoId);
        return await readBlobs(record.localPath, oids);
    }
}
async function commitInitial(cwd) {
    await runGit([
        'commit', '--no-verify', '-m', 'Initialize LLM Wiki',
    ], { cwd, timeoutMs: 120_000 });
}
//# sourceMappingURL=manager.js.map