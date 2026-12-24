/**
 * Atomic, secret-free plugin state documents under the plugin stateDir.
 *
 * Files: repositories.json, credentials.json, session-bindings.json, and
 * workspace-defaults.json. One serialized queue owns every mutation so
 * bindings and workspace defaults never interleave. A legacy git-identity.json
 * is ignored and never rewritten.
 * @module @trisetide/vicissitude-plume/state
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizeStoredPrompt } from "./prompt.js";
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function emptyState() {
    return { repositories: [], credentials: [], bindings: {}, defaults: {} };
}
function normalizeBindings(value) {
    if (!isRecord(value))
        return {};
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
        if (!isRecord(entry))
            continue;
        const repoId = entry['repoId'];
        if (repoId !== null && typeof repoId !== 'string')
            continue;
        const updatedAt = typeof entry['updatedAt'] === 'string' ? entry['updatedAt'] : new Date(0).toISOString();
        result[key] = {
            repoId,
            injectMemoryPrompt: typeof entry['injectMemoryPrompt'] === 'boolean' ? entry['injectMemoryPrompt'] : true,
            injectOverview: typeof entry['injectOverview'] === 'boolean' ? entry['injectOverview'] : true,
            updatedAt,
        };
    }
    return result;
}
function normalizeDefaults(value) {
    if (!isRecord(value))
        return {};
    const result = {};
    for (const [key, entry] of Object.entries(value)) {
        if (!isRecord(entry))
            continue;
        const repoId = entry['repoId'];
        if (repoId !== null && typeof repoId !== 'string')
            continue;
        const updatedAt = typeof entry['updatedAt'] === 'string' ? entry['updatedAt'] : new Date(0).toISOString();
        result[key] = { repoId, updatedAt };
    }
    return result;
}
function normalizeRepositories(value) {
    if (!Array.isArray(value))
        return [];
    const result = [];
    for (const entry of value) {
        if (!isRecord(entry))
            continue;
        const repoId = entry['repoId'];
        if (typeof repoId !== 'string' || repoId === '')
            continue;
        const sync = isRecord(entry['sync']) ? entry['sync'] : {};
        const branch = typeof entry['branch'] === 'string' && entry['branch'] !== '' ? entry['branch'] : 'main';
        const legacyFingerprintBranch = typeof entry['legacyFingerprintBranch'] === 'string' && entry['legacyFingerprintBranch'] !== ''
            ? entry['legacyFingerprintBranch']
            : branch;
        const branchSync = {};
        if (isRecord(entry['branchSync'])) {
            for (const [name, syncValue] of Object.entries(entry['branchSync'])) {
                if (name === '' || name === branch)
                    continue;
                branchSync[name] = normalizeSync(syncValue);
            }
        }
        result.push({
            repoId,
            name: typeof entry['name'] === 'string' ? entry['name'] : repoId,
            kind: entry['kind'] === 'remote' ? 'remote' : 'local',
            location: typeof entry['location'] === 'string' ? entry['location'] : '',
            localPath: typeof entry['localPath'] === 'string' ? entry['localPath'] : '',
            branch,
            legacyFingerprintBranch,
            credentialRef: typeof entry['credentialRef'] === 'string' ? entry['credentialRef'] : null,
            autoPush: entry['autoPush'] !== false,
            formatVersion: 1,
            createdAt: typeof entry['createdAt'] === 'string' ? entry['createdAt'] : new Date(0).toISOString(),
            updatedAt: typeof entry['updatedAt'] === 'string' ? entry['updatedAt'] : new Date(0).toISOString(),
            recovery: typeof entry['recovery'] === 'string' && entry['recovery'] !== '' ? entry['recovery'] : null,
            pendingReconcile: isRecord(entry['pendingReconcile'])
                && typeof entry['pendingReconcile']['oldHead'] === 'string'
                && typeof entry['pendingReconcile']['newHead'] === 'string'
                ? { oldHead: entry['pendingReconcile']['oldHead'], newHead: entry['pendingReconcile']['newHead'] }
                : null,
            sync: normalizeSync(sync),
            branchSync,
            prompt: normalizeStoredPrompt(entry['prompt']),
        });
    }
    return result;
}
function normalizeSync(value) {
    const sync = isRecord(value) ? value : {};
    const state = sync['state'];
    return {
        state: state === 'pending' || state === 'synced' || state === 'failed' || state === 'diverged' ? state : 'idle',
        lastError: typeof sync['lastError'] === 'string' ? sync['lastError'] : null,
        lastErrorCode: typeof sync['lastErrorCode'] === 'string' ? sync['lastErrorCode'] : null,
        lastAttemptAt: typeof sync['lastAttemptAt'] === 'string' ? sync['lastAttemptAt'] : null,
        commitsAhead: typeof sync['commitsAhead'] === 'number' && Number.isFinite(sync['commitsAhead']) ? sync['commitsAhead'] : 0,
    };
}
function normalizeCredentials(value) {
    if (!Array.isArray(value))
        return [];
    const result = [];
    for (const entry of value) {
        if (!isRecord(entry))
            continue;
        const credentialId = entry['credentialId'];
        if (typeof credentialId !== 'string' || credentialId === '')
            continue;
        result.push({
            credentialId,
            name: typeof entry['name'] === 'string' && entry['name'] !== '' ? entry['name'] : credentialId,
            type: entry['type'] === 'ssh' ? 'ssh' : 'https',
            username: typeof entry['username'] === 'string' && entry['username'] !== '' ? entry['username'] : null,
            host: typeof entry['host'] === 'string' && entry['host'].trim() !== '' ? entry['host'].trim() : null,
            createdAt: typeof entry['createdAt'] === 'string' ? entry['createdAt'] : new Date(0).toISOString(),
            updatedAt: typeof entry['updatedAt'] === 'string' ? entry['updatedAt'] : new Date(0).toISOString(),
        });
    }
    return result;
}
/** One serialized multi-document state store. */
export class StateStore {
    stateDir;
    /** Resolves after the first load (and initial file creation). */
    ready;
    data = emptyState();
    queue = Promise.resolve();
    loaded = false;
    constructor(stateDir) {
        this.stateDir = stateDir;
        this.ready = this.load();
    }
    file(name) {
        return join(this.stateDir, name);
    }
    async readJson(name) {
        try {
            const raw = await readFile(this.file(name), 'utf8');
            return JSON.parse(raw);
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return undefined;
            throw error;
        }
    }
    async load() {
        await mkdir(this.stateDir, { recursive: true, mode: 0o700 });
        const [repositories, credentials, bindings, defaults] = await Promise.all([
            this.readJson('repositories.json'),
            this.readJson('credentials.json'),
            this.readJson('session-bindings.json'),
            this.readJson('workspace-defaults.json'),
        ]);
        const repositoryDoc = isRecord(repositories) ? repositories : {};
        const credentialDoc = isRecord(credentials) ? credentials : {};
        const bindingDoc = isRecord(bindings) ? bindings : {};
        const defaultDoc = isRecord(defaults) ? defaults : {};
        this.data = {
            repositories: normalizeRepositories(repositoryDoc['repositories']),
            credentials: normalizeCredentials(credentialDoc['credentials']),
            bindings: normalizeBindings(bindingDoc['bindings']),
            defaults: normalizeDefaults(defaultDoc['defaults']),
        };
        this.loaded = true;
    }
    async writeAtomic(name, value) {
        const file = this.file(name);
        const temporary = `${file}.${String(process.pid)}.${randomUUID()}.tmp`;
        await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
        for (let attempt = 0;; attempt += 1) {
            try {
                await rename(temporary, file);
                return;
            }
            catch (error) {
                const code = error.code;
                const retryable = code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
                if (!retryable || attempt >= 5)
                    throw error;
                await new Promise((resolve) => { setTimeout(resolve, 25 * (attempt + 1)); });
            }
        }
    }
    async persist(next, previous) {
        if (JSON.stringify(previous.repositories) !== JSON.stringify(next.repositories)) {
            await this.writeAtomic('repositories.json', { version: 1, repositories: next.repositories });
        }
        if (JSON.stringify(previous.credentials) !== JSON.stringify(next.credentials)) {
            await this.writeAtomic('credentials.json', { version: 1, credentials: next.credentials });
        }
        if (JSON.stringify(previous.bindings) !== JSON.stringify(next.bindings)) {
            await this.writeAtomic('session-bindings.json', { version: 1, bindings: next.bindings });
        }
        if (JSON.stringify(previous.defaults) !== JSON.stringify(next.defaults)) {
            await this.writeAtomic('workspace-defaults.json', { version: 1, defaults: next.defaults });
        }
    }
    /** Wait for the initial load and run one serialized mutation. */
    async mutate(mutator) {
        await this.ready;
        let committed;
        const task = this.queue.then(async () => {
            if (!this.loaded)
                await this.ready;
            const previous = this.data;
            const draft = structuredClone(previous);
            mutator(draft);
            await this.persist(draft, previous);
            this.data = draft;
            committed = structuredClone(draft);
        });
        this.queue = task.then(() => undefined, () => undefined);
        await task;
        if (committed === undefined)
            throw new Error('vicissitude-plume state mutation did not commit');
        return committed;
    }
    /** Read a detached snapshot of every state document. */
    async read() {
        await this.ready;
        await this.queue;
        return structuredClone(this.data);
    }
    /** Find one repository record. */
    async repository(repoId) {
        const state = await this.read();
        return state.repositories.find(repo => repo.repoId === repoId);
    }
}
/** Build a fresh timestamp string. */
export function nowIso() {
    return new Date().toISOString();
}
//# sourceMappingURL=state.js.map