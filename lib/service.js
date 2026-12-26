/**
 * Host service of Vicissitude-Plume: composes state, repositories, sessions,
 * tools and the read-only browser RPC surface. Every Remote method is also
 * callable from the Web Client through the Connection RPC namespace
 * `vicissitudePlume`.
 * @module @trisetide/vicissitude-plume/service
 */
var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { WikiError, errorCode, errorMessage } from "./errors.js";
import { StateStore, nowIso } from "./state.js";
import { WIKI_TOOL_NAMES, WIKI_TOOL_NAME_ZH } from "./types.js";
import { CredentialService } from "./repo/credentials.js";
import { GitAskpass } from "./repo/git.js";
import { RepoManager } from "./repo/manager.js";
import { SessionLocator } from "./session/locator.js";
import { SessionBindings } from "./session/bindings.js";
import { ToolGate } from "./session/tool-gate.js";
import { WikiPromptInjector } from "./session/prompt-injection.js";
import { validateRepositoryPrompt } from "./prompt.js";
import { SearchService } from "./wiki/search.js";
import { WikiService } from "./wiki/service.js";
import { GraphService } from "./wiki/graph.js";
import { executeWikiCommit } from "./wiki/commit.js";
import { defineWikiTools } from "./tools.js";
import { reconcileBeforeWrite } from "./repo/reconcile.js";
import { syncRemoteBranch } from "./repo/remote-sync.js";
import { resolveBranch } from "./repo/branches.js";
function fail(error) {
    if (error instanceof RemoteError)
        throw error;
    if (error instanceof WikiError) {
        throw new RemoteError(`vicissitudePlume/${error.code}`, error.message, { ...error.details });
    }
    // The Connection client requires error.details to be an object; undefined
    // makes it reject the whole envelope and hide the real failure.
    throw new RemoteError('vicissitudePlume/WIKI_INTERNAL', errorMessage(error), {});
}
function nonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim() === '')
        throw new WikiError('WIKI_INVALID_INPUT', `${label} is required`);
    return value.trim();
}
let VicissitudePlumeService = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _state_decorators;
    let _addRepo_decorators;
    let _updateRepo_decorators;
    let _setRepoPrompt_decorators;
    let _deleteRepo_decorators;
    let _retrySync_decorators;
    let _pullRepo_decorators;
    let _repairRepo_decorators;
    let _testConnection_decorators;
    let _testRepo_decorators;
    let _addCredential_decorators;
    let _updateCredential_decorators;
    let _setCredentialSecret_decorators;
    let _clearCredentialSecret_decorators;
    let _deleteCredential_decorators;
    let _loginCredential_decorators;
    let _getSessionRepo_decorators;
    let _setSessionRepo_decorators;
    let _setSessionInjection_decorators;
    let _browse_decorators;
    let _browserSearch_decorators;
    let _browserRead_decorators;
    let _browserHistory_decorators;
    let _browserLint_decorators;
    let _browserGraph_decorators;
    return class VicissitudePlumeService extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _state_decorators = [Remote('state')];
            _addRepo_decorators = [Remote('addRepo')];
            _updateRepo_decorators = [Remote('updateRepo')];
            _setRepoPrompt_decorators = [Remote('setRepoPrompt')];
            _deleteRepo_decorators = [Remote('deleteRepo')];
            _retrySync_decorators = [Remote('retrySync')];
            _pullRepo_decorators = [Remote('pullRepo')];
            _repairRepo_decorators = [Remote('repairRepo')];
            _testConnection_decorators = [Remote('testConnection')];
            _testRepo_decorators = [Remote('testRepo')];
            _addCredential_decorators = [Remote('addCredential')];
            _updateCredential_decorators = [Remote('updateCredential')];
            _setCredentialSecret_decorators = [Remote('setCredentialSecret')];
            _clearCredentialSecret_decorators = [Remote('clearCredentialSecret')];
            _deleteCredential_decorators = [Remote('deleteCredential')];
            _loginCredential_decorators = [Remote('loginCredential')];
            _getSessionRepo_decorators = [Remote('getSessionRepo')];
            _setSessionRepo_decorators = [Remote('setSessionRepo')];
            _setSessionInjection_decorators = [Remote('setSessionInjection')];
            _browse_decorators = [Remote('browse')];
            _browserSearch_decorators = [Remote('browserSearch')];
            _browserRead_decorators = [Remote('browserRead')];
            _browserHistory_decorators = [Remote('browserHistory')];
            _browserLint_decorators = [Remote('browserLint')];
            _browserGraph_decorators = [Remote('browserGraph')];
            __esDecorate(this, null, _state_decorators, { kind: "method", name: "state", static: false, private: false, access: { has: obj => "state" in obj, get: obj => obj.state }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _addRepo_decorators, { kind: "method", name: "addRepo", static: false, private: false, access: { has: obj => "addRepo" in obj, get: obj => obj.addRepo }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _updateRepo_decorators, { kind: "method", name: "updateRepo", static: false, private: false, access: { has: obj => "updateRepo" in obj, get: obj => obj.updateRepo }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setRepoPrompt_decorators, { kind: "method", name: "setRepoPrompt", static: false, private: false, access: { has: obj => "setRepoPrompt" in obj, get: obj => obj.setRepoPrompt }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _deleteRepo_decorators, { kind: "method", name: "deleteRepo", static: false, private: false, access: { has: obj => "deleteRepo" in obj, get: obj => obj.deleteRepo }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _retrySync_decorators, { kind: "method", name: "retrySync", static: false, private: false, access: { has: obj => "retrySync" in obj, get: obj => obj.retrySync }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _pullRepo_decorators, { kind: "method", name: "pullRepo", static: false, private: false, access: { has: obj => "pullRepo" in obj, get: obj => obj.pullRepo }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _repairRepo_decorators, { kind: "method", name: "repairRepo", static: false, private: false, access: { has: obj => "repairRepo" in obj, get: obj => obj.repairRepo }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _testConnection_decorators, { kind: "method", name: "testConnection", static: false, private: false, access: { has: obj => "testConnection" in obj, get: obj => obj.testConnection }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _testRepo_decorators, { kind: "method", name: "testRepo", static: false, private: false, access: { has: obj => "testRepo" in obj, get: obj => obj.testRepo }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _addCredential_decorators, { kind: "method", name: "addCredential", static: false, private: false, access: { has: obj => "addCredential" in obj, get: obj => obj.addCredential }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _updateCredential_decorators, { kind: "method", name: "updateCredential", static: false, private: false, access: { has: obj => "updateCredential" in obj, get: obj => obj.updateCredential }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setCredentialSecret_decorators, { kind: "method", name: "setCredentialSecret", static: false, private: false, access: { has: obj => "setCredentialSecret" in obj, get: obj => obj.setCredentialSecret }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _clearCredentialSecret_decorators, { kind: "method", name: "clearCredentialSecret", static: false, private: false, access: { has: obj => "clearCredentialSecret" in obj, get: obj => obj.clearCredentialSecret }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _deleteCredential_decorators, { kind: "method", name: "deleteCredential", static: false, private: false, access: { has: obj => "deleteCredential" in obj, get: obj => obj.deleteCredential }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _loginCredential_decorators, { kind: "method", name: "loginCredential", static: false, private: false, access: { has: obj => "loginCredential" in obj, get: obj => obj.loginCredential }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _getSessionRepo_decorators, { kind: "method", name: "getSessionRepo", static: false, private: false, access: { has: obj => "getSessionRepo" in obj, get: obj => obj.getSessionRepo }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setSessionRepo_decorators, { kind: "method", name: "setSessionRepo", static: false, private: false, access: { has: obj => "setSessionRepo" in obj, get: obj => obj.setSessionRepo }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setSessionInjection_decorators, { kind: "method", name: "setSessionInjection", static: false, private: false, access: { has: obj => "setSessionInjection" in obj, get: obj => obj.setSessionInjection }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _browse_decorators, { kind: "method", name: "browse", static: false, private: false, access: { has: obj => "browse" in obj, get: obj => obj.browse }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _browserSearch_decorators, { kind: "method", name: "browserSearch", static: false, private: false, access: { has: obj => "browserSearch" in obj, get: obj => obj.browserSearch }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _browserRead_decorators, { kind: "method", name: "browserRead", static: false, private: false, access: { has: obj => "browserRead" in obj, get: obj => obj.browserRead }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _browserHistory_decorators, { kind: "method", name: "browserHistory", static: false, private: false, access: { has: obj => "browserHistory" in obj, get: obj => obj.browserHistory }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _browserLint_decorators, { kind: "method", name: "browserLint", static: false, private: false, access: { has: obj => "browserLint" in obj, get: obj => obj.browserLint }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _browserGraph_decorators, { kind: "method", name: "browserGraph", static: false, private: false, access: { has: obj => "browserGraph" in obj, get: obj => obj.browserGraph }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        ctx = __runInitializers(this, _instanceExtraInitializers);
        config;
        store;
        credentials;
        manager;
        search;
        wiki;
        graph;
        locator;
        bindings;
        gate;
        prompt;
        askpass;
        locks = new Map();
        lifetime = new AbortController();
        started = false;
        /** Resolves after the non-blocking startup synchronization pass settled (awaitable by tests/callers). */
        startupSync = Promise.resolve();
        constructor(ctx, config) {
            super(ctx, 'vicissitudePlume', { namespace: 'vicissitudePlume' });
            this.ctx = ctx;
            this.config = config;
            this.askpass = new GitAskpass(config.stateDir);
            this.store = new StateStore(config.stateDir);
            this.credentials = new CredentialService(ctx, this.store);
            this.manager = new RepoManager({
                stateDir: config.stateDir, store: this.store, credentials: this.credentials, askpass: this.askpass,
            });
            this.search = new SearchService(this.manager);
            this.wiki = new WikiService(this.manager, this.search);
            this.graph = new GraphService(this.manager);
            this.locator = new SessionLocator(ctx);
            this.bindings = new SessionBindings(this.store, this.locator);
            this.gate = new ToolGate(ctx, this.bindings);
            this.prompt = new WikiPromptInjector(ctx, this.bindings, this.manager);
        }
        /** Wait for state and register tools/listeners; called once from apply(). */
        async init() {
            if (this.started)
                return;
            this.started = true;
            await this.store.ready;
            for (const tool of defineWikiTools(this)) {
                this.ctx.effect(() => this.ctx.tools.register(tool), `vicissitude-plume.tool:${tool.name}`);
            }
            this.ctx.effect(() => () => {
                this.lifetime.abort();
                this.prompt.dispose();
                this.gate.dispose();
            }, 'vicissitude-plume.lifetime');
            this.ctx.on('session/created', (session) => {
                void this.bindings.ensure(session.id, session.header.cwd).catch(() => undefined);
            });
            // Event-driven remote synchronization: only the first step of each turn
            // fetches origin (no timer and no per-substep network calls). Sync errors
            // are recorded in branch sync state and never reject the step.
            this.ctx.on('agent/pre-step', async (payload, next) => {
                if (payload.step === 1 && !payload.signal.aborted) {
                    await this.syncSessionRepository(payload.agent.session.id, payload.agent.session.header.cwd, payload.signal);
                }
                return await next();
            });
            this.ctx.effect(() => () => { }, 'vicissitude-plume.listeners');
            // Optional pure display metadata: no hard dependency on Relentless-Sword.
            this.ctx.inject(['relentlessSword'], (scope) => {
                const port = scope.get('relentlessSword');
                if (port?.registerToolName === undefined)
                    return;
                for (const [toolId, nameZh] of Object.entries(WIKI_TOOL_NAME_ZH)) {
                    scope.effect(() => {
                        const result = port.registerToolName(toolId, nameZh);
                        return typeof result === 'function' ? result : () => undefined;
                    }, `vicissitude-plume.tool-name:${toolId}`);
                }
            });
            await this.gate.start();
            await this.prompt.start();
            // DSH startup/plugin load: fetch and fast-forward every configured
            // repository's default branch once, without blocking init or throwing.
            this.startupSync = this.runStartupSync();
        }
        emitChange(action, extra = {}) {
            try {
                ;
                this.ctx.emit('vicissitude-plume/change', { action, ...extra, at: nowIso() });
            }
            catch { /* host event is advisory */ }
        }
        /** Run a repository-mutating callback under the in-process repository lock. */
        async withRepoLock(repoId, task) {
            const previous = this.locks.get(repoId) ?? Promise.resolve();
            let release;
            const current = new Promise((resolve) => { release = resolve; });
            this.locks.set(repoId, previous.then(() => current));
            await previous;
            try {
                return await task();
            }
            finally {
                release();
            }
        }
        /**
         * Best-effort sync of one Session's selected repository before a model step.
         * Never throws: the branch sync state carries any failure, and prompt caches
         * refresh only after a fast-forward actually changed local refs.
         */
        async syncSessionRepository(sessionId, cwd, signal) {
            try {
                if (this.lifetime.signal.aborted)
                    return;
                const binding = await this.bindings.ensureBinding(sessionId, cwd, signal);
                if (binding.repoId === null)
                    return;
                const repoId = binding.repoId;
                const result = await this.withRepoLock(repoId, async () => {
                    if (this.lifetime.signal.aborted)
                        return undefined;
                    return await syncRemoteBranch({ manager: this.manager, search: this.search }, repoId, undefined, { signal });
                });
                if (result === undefined)
                    return;
                if (result.changed)
                    await this.prompt.refreshAll();
                if (result.changed || result.status === 'failed' || result.status === 'diverged') {
                    this.emitChange(result.changed ? 'repo-auto-synced' : 'repo-sync-failed', {
                        repoId, branch: result.branch, status: result.status,
                    });
                }
            }
            catch { /* pre-step sync is best-effort; recorded state is the visible outcome */ }
        }
        /**
         * Non-blocking startup pass over every configured repository, sequentially.
         * Uses the non-strict sync (failures become branch state) and a disposed
         * plugin stops between repositories; no repository failure escapes here.
         */
        async runStartupSync() {
            try {
                const state = await this.store.read();
                for (const repo of state.repositories) {
                    if (this.lifetime.signal.aborted)
                        return;
                    try {
                        const result = await this.withRepoLock(repo.repoId, async () => {
                            if (this.lifetime.signal.aborted)
                                return undefined;
                            return await syncRemoteBranch({ manager: this.manager, search: this.search }, repo.repoId, undefined, {
                                signal: this.lifetime.signal,
                            });
                        });
                        if (result === undefined || this.lifetime.signal.aborted)
                            continue;
                        if (result.changed)
                            await this.prompt.refreshAll();
                        if (result.changed || result.status === 'failed' || result.status === 'diverged') {
                            this.emitChange(result.changed ? 'repo-startup-synced' : 'repo-sync-failed', {
                                repoId: repo.repoId, branch: result.branch, status: result.status, startup: true,
                            });
                        }
                    }
                    catch { /* a single repository failure must not stop the startup pass */ }
                }
            }
            catch { /* unreadable state cannot fail plugin startup */ }
        }
        async snapshot() {
            return {
                repos: await this.manager.listViews(),
                credentials: await this.credentials.listViews(),
                stateDir: this.config.stateDir,
            };
        }
        // ── Snapshot / settings RPC ───────────────────────────────────────────
        /** Read the complete secret-free settings snapshot. */
        async state() {
            try {
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Add and initialize (or validate) a local/remote Wiki repository. */
        async addRepo(input) {
            try {
                await this.manager.addRepository(input);
                await this.prompt.refreshAll();
                this.emitChange('repo-added');
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Edit name, branch, credential reference, or autoPush of a repository. */
        async updateRepo(input) {
            try {
                const repoId = nonEmptyString(input.repoId, 'repoId');
                const patch = input.patch ?? {};
                await this.manager.updateRepository(repoId, patch);
                await this.prompt.refreshAll();
                this.emitChange('repo-updated', { repoId });
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Save one repository's memory prompt configuration. */
        async setRepoPrompt(input) {
            try {
                const repoId = nonEmptyString(input.repoId, 'repoId');
                const validated = validateRepositoryPrompt(input.prompt);
                if (!validated.ok)
                    throw new WikiError('WIKI_INVALID_INPUT', validated.message);
                await this.manager.updateRepository(repoId, { prompt: validated.prompt });
                await this.prompt.refreshAll();
                this.emitChange('repo-prompt-updated', { repoId });
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Delete repository configuration (files and bindings are kept). */
        async deleteRepo(repoId) {
            try {
                await this.manager.removeRepository(nonEmptyString(repoId, 'repoId'));
                await this.prompt.refreshAll();
                this.emitChange('repo-deleted', { repoId });
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Fetch and fast-forward one branch when safe, then retry its push without force; merge/rebase remain disabled. */
        async retrySync(repoId, branch) {
            try {
                const id = nonEmptyString(repoId, 'repoId');
                await this.withRepoLock(id, async () => {
                    const resolved = await resolveBranch(this.manager, id, branch, this.lifetime.signal);
                    await syncRemoteBranch({ manager: this.manager, search: this.search }, id, resolved.branch, {
                        strict: true, signal: this.lifetime.signal,
                    });
                    await this.manager.retrySync(id, branch);
                });
                await this.prompt.refreshAll();
                this.emitChange('repo-synced', { repoId: id, ...(branch === undefined ? {} : { branch }) });
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /**
         * Pull one branch (default branch when omitted): fetch origin, fast-forward
         * only a local ancestor, rebuild that branch's search index, then refresh
         * prompt caches. Never pushes, merges, rebases, or force-pushes. The cache
         * is checked even when the strict sync fails so callers never keep a stale
         * index; the original sync error remains the reported failure.
         */
        async pullRepo(repoId, branch) {
            let resolvedBranch;
            try {
                const id = nonEmptyString(repoId, 'repoId');
                await this.withRepoLock(id, async () => {
                    const resolved = await resolveBranch(this.manager, id, branch, this.lifetime.signal);
                    resolvedBranch = resolved.branch;
                    let syncError;
                    try {
                        await syncRemoteBranch({ manager: this.manager, search: this.search }, id, resolved.branch, {
                            strict: true, signal: this.lifetime.signal,
                        });
                    }
                    catch (error) {
                        syncError = error;
                    }
                    let cacheError;
                    try {
                        await this.search.ensureFresh(id, resolved.branch, this.lifetime.signal);
                    }
                    catch (error) {
                        cacheError = error;
                    }
                    if (syncError !== undefined)
                        throw syncError;
                    if (cacheError !== undefined)
                        throw cacheError;
                });
                await this.prompt.refreshAll();
                this.emitChange('repo-pulled', { repoId: id, branch: resolvedBranch });
                return await this.snapshot();
            }
            catch (error) {
                await this.prompt.refreshAll().catch(() => undefined);
                fail(error);
            }
        }
        /** Retry safe reconciliation of a pending commit / recovery marker without ever forcing a checkout. */
        async repairRepo(repoId) {
            try {
                const repoIdValue = nonEmptyString(repoId, 'repoId');
                await this.withRepoLock(repoIdValue, async () => {
                    await reconcileBeforeWrite({ manager: this.manager, search: this.search }, repoIdValue, undefined, this.lifetime.signal);
                });
                this.emitChange('repo-repaired', { repoId: repoIdValue });
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Test a remote location with an optional stored credential. */
        async testConnection(input) {
            try {
                return await this.manager.testConnection(input);
            }
            catch (error) {
                return { ok: false, message: errorMessage(error), code: errorCode(error) };
            }
        }
        /** Test one configured repository's remote. */
        async testRepo(repoId) {
            try {
                return await this.manager.testRepository(repoId);
            }
            catch (error) {
                return { ok: false, message: redactErrorMessage(error), code: errorCode(error) };
            }
        }
        /** Add a reusable Git credential profile (secret is set separately). */
        async addCredential(input) {
            try {
                await this.credentials.create(input);
                this.emitChange('credential-added');
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Edit a credential profile's non-secret fields. */
        async updateCredential(input) {
            try {
                await this.credentials.update(nonEmptyString(input.credentialId, 'credentialId'), input);
                this.emitChange('credential-updated');
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Store an HTTPS credential secret in the DSH credentials service. */
        async setCredentialSecret(input) {
            try {
                if (typeof input.secret !== 'string')
                    throw new WikiError('WIKI_INVALID_INPUT', 'secret must be a string');
                await this.credentials.setSecret(nonEmptyString(input.credentialId, 'credentialId'), input.secret);
                this.emitChange('credential-secret-updated');
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Remove an HTTPS credential secret. */
        async clearCredentialSecret(credentialId) {
            try {
                await this.credentials.clearSecret(nonEmptyString(credentialId, 'credentialId'));
                this.emitChange('credential-secret-cleared');
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /** Delete an unreferenced credential profile and its stored secret. */
        async deleteCredential(credentialId) {
            try {
                await this.credentials.delete(nonEmptyString(credentialId, 'credentialId'));
                this.emitChange('credential-deleted');
                return await this.snapshot();
            }
            catch (error) {
                fail(error);
            }
        }
        /**
         * Ask the system Git credential helper (GUI or terminal prompt as configured
         * by Git) to sign in for an HTTPS credential, then persist only its username
         * and token through the DSH credentials service.
         */
        async loginCredential(credentialId) {
            try {
                const id = nonEmptyString(credentialId, 'credentialId');
                const outcome = await this.credentials.loginWithSystemGit(id, this.config.stateDir, this.lifetime.signal);
                if (outcome.ok)
                    this.emitChange('credential-logged-in', { credentialId: id });
                return {
                    ok: outcome.ok,
                    message: outcome.message,
                    ...(outcome.code === undefined ? {} : { code: outcome.code }),
                    snapshot: await this.snapshot(),
                };
            }
            catch (error) {
                fail(error);
            }
        }
        // ── Session selection RPC ─────────────────────────────────────────────
        /** Resolve a Session's selected repository, inheriting the workspace default when new. */
        async getSessionRepo(sessionId) {
            try {
                const binding = await this.bindings.ensureBinding(sessionId);
                const workspaceKey = await this.locator.workspaceKeyFor(sessionId);
                return {
                    sessionId, repoId: binding.repoId, workspaceKey,
                    injectMemoryPrompt: binding.injectMemoryPrompt, injectOverview: binding.injectOverview,
                    repos: await this.manager.listViews(),
                };
            }
            catch (error) {
                fail(error);
            }
        }
        /** Change one Session's repository and update the workspace default; null means no Wiki. */
        async setSessionRepo(input) {
            try {
                const sessionId = nonEmptyString(input.sessionId, 'sessionId');
                const repoId = input.repoId === null ? null : nonEmptyString(input.repoId, 'repoId');
                if (repoId !== null)
                    await this.manager.requireRecord(repoId);
                await this.bindings.setSessionRepo(sessionId, repoId);
                await this.prompt.refreshSession(sessionId);
                await this.gate.reconcileSession(sessionId);
                this.emitChange('session-repo-changed', { sessionId, repoId });
                return await this.getSessionRepo(sessionId);
            }
            catch (error) {
                fail(error);
            }
        }
        /** Change one Session's independent prompt/overview injection switches. */
        async setSessionInjection(input) {
            try {
                const sessionId = nonEmptyString(input.sessionId, 'sessionId');
                if (input.injectMemoryPrompt !== undefined && typeof input.injectMemoryPrompt !== 'boolean') {
                    throw new WikiError('WIKI_INVALID_INPUT', 'injectMemoryPrompt must be a boolean');
                }
                if (input.injectOverview !== undefined && typeof input.injectOverview !== 'boolean') {
                    throw new WikiError('WIKI_INVALID_INPUT', 'injectOverview must be a boolean');
                }
                const patch = {
                    ...(input.injectMemoryPrompt === undefined ? {} : { injectMemoryPrompt: input.injectMemoryPrompt }),
                    ...(input.injectOverview === undefined ? {} : { injectOverview: input.injectOverview }),
                };
                await this.bindings.setSessionInjections(sessionId, patch);
                await this.prompt.refreshSession(sessionId);
                this.emitChange('session-injection-changed', { sessionId, ...patch });
                return await this.getSessionRepo(sessionId);
            }
            catch (error) {
                fail(error);
            }
        }
        // ── Read-only browser RPC ─────────────────────────────────────────────
        async browse(input) {
            try {
                return await this.wiki.listPages(nonEmptyString(input.repoId, 'repoId'), input.includeArchived === true, input.branch, this.lifetime.signal);
            }
            catch (error) {
                fail(error);
            }
        }
        async browserSearch(input) {
            try {
                return await this.search.search(nonEmptyString(input.repoId, 'repoId'), {
                    query: input.query,
                    ...(input.branch === undefined ? {} : { branch: input.branch }),
                    ...(input.kind === undefined ? {} : { kind: input.kind }),
                    ...(input.includeArchived === undefined ? {} : { includeArchived: input.includeArchived }),
                    ...(input.limit === undefined ? {} : { limit: input.limit }),
                    ...(input.after === undefined ? {} : { after: input.after }),
                    ...(input.before === undefined ? {} : { before: input.before }),
                }, this.lifetime.signal);
            }
            catch (error) {
                fail(error);
            }
        }
        async browserRead(input) {
            try {
                return await this.wiki.read(nonEmptyString(input.repoId, 'repoId'), {
                    ref: input.ref,
                    ...(input.branch === undefined ? {} : { branch: input.branch }),
                    ...(input.revision === undefined ? {} : { revision: input.revision }),
                    ...(input.offset === undefined ? {} : { offset: input.offset }),
                    ...(input.limit === undefined ? {} : { limit: input.limit }),
                }, this.lifetime.signal);
            }
            catch (error) {
                fail(error);
            }
        }
        async browserHistory(input) {
            try {
                return await this.wiki.history(nonEmptyString(input.repoId, 'repoId'), {
                    pageId: input.pageId,
                    ...(input.branch === undefined ? {} : { branch: input.branch }),
                    ...(input.limit === undefined ? {} : { limit: input.limit }),
                    ...(input.offset === undefined ? {} : { offset: input.offset }),
                }, this.lifetime.signal);
            }
            catch (error) {
                fail(error);
            }
        }
        async browserLint(input) {
            try {
                return await this.wiki.lint(nonEmptyString(input.repoId, 'repoId'), input.branch, this.lifetime.signal);
            }
            catch (error) {
                fail(error);
            }
        }
        async browserGraph(input) {
            try {
                return await this.graph.graph(nonEmptyString(input.repoId, 'repoId'), {
                    ...(input.branch === undefined ? {} : { branch: input.branch }),
                    ...(input.includeArchived === undefined ? {} : { includeArchived: input.includeArchived }),
                }, this.lifetime.signal);
            }
            catch (error) {
                fail(error);
            }
        }
        // ── Model tool backends ───────────────────────────────────────────────
        async repoForTool(sessionId, hasToolStep) {
            if (sessionId === undefined || sessionId === '')
                throw new WikiError('WIKI_ACTOR_REQUIRED', 'Wiki tools require a calling Session');
            const repoId = await this.gate.repoForCall(sessionId, hasToolStep);
            if (repoId === null)
                throw new WikiError('WIKI_NO_REPO_SELECTED', 'this Session has no Wiki repository selected; choose one in the Wiki repository picker');
            const record = await this.manager.getRecord(repoId);
            if (record === undefined)
                throw new WikiError('WIKI_REPO_UNAVAILABLE', `the selected Wiki repository is unavailable: ${repoId}`);
            return repoId;
        }
        /** Backend of wiki_search. */
        async toolSearch(sessionId, hasToolStep, input, signal) {
            const repoId = await this.repoForTool(sessionId, hasToolStep);
            return await this.search.search(repoId, input, signal);
        }
        /** Backend of wiki_read. */
        async toolRead(sessionId, hasToolStep, input, signal) {
            const repoId = await this.repoForTool(sessionId, hasToolStep);
            return await this.wiki.read(repoId, input, signal);
        }
        /** Backend of wiki_history. */
        async toolHistory(sessionId, hasToolStep, input, signal) {
            const repoId = await this.repoForTool(sessionId, hasToolStep);
            return await this.wiki.history(repoId, input, signal);
        }
        /** Backend of wiki_lint. */
        async toolLint(sessionId, hasToolStep, input, signal) {
            const repoId = await this.repoForTool(sessionId, hasToolStep);
            return await this.wiki.lint(repoId, input.branch, signal);
        }
        /** Backend of wiki_commit (the only writing tool). */
        async toolCommit(sessionId, hasToolStep, input, signal) {
            if (sessionId === undefined || sessionId === '')
                throw new WikiError('WIKI_ACTOR_REQUIRED', 'wiki_commit requires a calling Session');
            const repoId = await this.repoForTool(sessionId, hasToolStep);
            try {
                const result = await this.withRepoLock(repoId, async () => await executeWikiCommit({
                    manager: this.manager, search: this.search, repoId, sessionId,
                    onRemoteAdvanced: async () => { await this.prompt.refreshAll(); },
                }, input, signal));
                await this.prompt.refreshAll();
                this.emitChange('tool-commit', {
                    repoId, branch: result.branch, createdBranch: result.createdBranch, replayed: result.replayed, changeSetId: result.changeSetId,
                });
                return result;
            }
            catch (error) {
                // A preflight fast-forward can move HEAD before the commit is rejected
                // (for example a baseRevision conflict); still refresh the overview cache.
                await this.prompt.refreshAll().catch(() => undefined);
                throw error;
            }
        }
    };
})();
export { VicissitudePlumeService };
function redactErrorMessage(error) {
    const message = errorMessage(error);
    return message.replace(/https?:\/\/[^\s'"]+/g, match => match.replace(/\/\/[^/@]+@/, '//***@'));
}
export { WIKI_TOOL_NAMES };
//# sourceMappingURL=service.js.map