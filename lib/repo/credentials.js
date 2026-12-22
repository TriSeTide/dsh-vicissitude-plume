/**
 * Git credential profiles. Metadata (id, display name, type, username) lives
 * in plugin state; the secret itself only ever lives in the DSH credentials
 * service. No secret is returned to the Client or written to a file or log.
 * @module @trisetide/vicissitude-plume/repo/credentials
 */
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { WikiError, errorCode, errorMessage } from "../errors.js";
import { nowIso } from "../state.js";
import { redactText, runGit } from "./git.js";
import { normalizeCredentialHost } from "./host.js";
export const CREDENTIAL_SCOPE = 'vicissitude-plume';
function loginFailure(code, message) {
    return { ok: false, code, message };
}
function credentialUsername(input) {
    const username = input.username === undefined || input.username === null ? '' : input.username.trim();
    if (input.type === 'https' && username === '') {
        throw new WikiError('WIKI_INVALID_INPUT', 'username is required for HTTPS credentials');
    }
    return username === '' ? null : username;
}
function parseCredentialFill(output) {
    let username;
    let password;
    for (const line of output.split(/\r?\n/)) {
        const separator = line.indexOf('=');
        if (separator <= 0)
            continue;
        const key = line.slice(0, separator);
        const value = line.slice(separator + 1);
        if (key === 'username')
            username = value;
        else if (key === 'password')
            password = value;
    }
    return { username, password };
}
function parseSecret(record) {
    if (record === undefined || record.kind !== 'grant')
        return undefined;
    const payload = record.payload;
    if (typeof payload !== 'object' || payload === null)
        return undefined;
    const secret = payload.secret;
    return typeof secret === 'string' && secret !== '' ? secret : undefined;
}
/** Host-side credential metadata and secret seam. */
export class CredentialService {
    ctx;
    store;
    constructor(ctx, store) {
        this.ctx = ctx;
        this.store = store;
    }
    port() {
        return this.ctx.get('credentials');
    }
    key(credentialId) {
        return credentialKey(CREDENTIAL_SCOPE, credentialId);
    }
    requirePort() {
        const port = this.port();
        if (port === undefined) {
            throw new WikiError('WIKI_CREDENTIAL_STORE_UNAVAILABLE', 'DSH credentials service is not available in this profile');
        }
        return port;
    }
    async hasSecret(credentialId) {
        const port = this.port();
        if (port === undefined)
            return false;
        try {
            return (await port.describeRecord(this.key(credentialId))).configured;
        }
        catch {
            return false;
        }
    }
    async readSecret(credentialId) {
        const port = this.port();
        if (port === undefined)
            return undefined;
        try {
            return parseSecret(await port.readRecord(this.key(credentialId)));
        }
        catch {
            return undefined;
        }
    }
    async listViews() {
        const state = await this.store.read();
        return await Promise.all(state.credentials.map(async (meta) => ({
            ...meta,
            secretSet: meta.type === 'https' ? await this.hasSecret(meta.credentialId) : false,
        })));
    }
    async create(input) {
        const name = input.name.trim();
        if (name === '')
            throw new WikiError('WIKI_INVALID_INPUT', 'credential name is required');
        if (input.type !== 'https' && input.type !== 'ssh')
            throw new WikiError('WIKI_INVALID_INPUT', 'credential type must be https or ssh');
        const username = credentialUsername(input);
        const credentialId = `cred-${randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const now = nowIso();
        const host = normalizeCredentialHost(input.host);
        const meta = {
            credentialId,
            name,
            type: input.type,
            username,
            host,
            createdAt: now,
            updatedAt: now,
        };
        await this.store.mutate((draft) => { draft.credentials.push(meta); });
        return meta;
    }
    async update(credentialId, input) {
        const name = input.name.trim();
        if (name === '')
            throw new WikiError('WIKI_INVALID_INPUT', 'credential name is required');
        if (input.type !== 'https' && input.type !== 'ssh')
            throw new WikiError('WIKI_INVALID_INPUT', 'credential type must be https or ssh');
        const username = credentialUsername(input);
        const host = normalizeCredentialHost(input.host);
        let updated;
        await this.store.mutate((draft) => {
            const index = draft.credentials.findIndex(entry => entry.credentialId === credentialId);
            if (index === -1)
                throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialId}`);
            const current = draft.credentials[index];
            updated = {
                ...current,
                name,
                type: input.type,
                username,
                host,
                updatedAt: nowIso(),
            };
            draft.credentials[index] = updated;
        });
        if (input.type === 'ssh')
            await this.clearSecret(credentialId);
        return updated;
    }
    async setSecret(credentialId, secret) {
        const state = await this.store.read();
        const meta = state.credentials.find(entry => entry.credentialId === credentialId);
        if (meta === undefined)
            throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialId}`);
        if (meta.type !== 'https')
            throw new WikiError('WIKI_INVALID_INPUT', 'only HTTPS credentials accept a stored secret; SSH uses ssh-agent');
        if (secret === '') {
            await this.clearSecret(credentialId);
            return;
        }
        const port = this.requirePort();
        await port.modifyRecord(this.key(credentialId), async () => ({ kind: 'grant', payload: { secret } }));
    }
    async clearSecret(credentialId) {
        const port = this.port();
        if (port === undefined)
            return;
        await port.deleteRecord(this.key(credentialId));
    }
    async delete(credentialId) {
        const state = await this.store.read();
        if (!state.credentials.some(entry => entry.credentialId === credentialId)) {
            throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialId}`);
        }
        const usedBy = state.repositories.filter(repo => repo.credentialRef === credentialId).map(repo => repo.name);
        if (usedBy.length > 0) {
            throw new WikiError('WIKI_CREDENTIAL_IN_USE', `credential is used by repositories: ${usedBy.join(', ')}`);
        }
        await this.store.mutate((draft) => {
            draft.credentials = draft.credentials.filter(entry => entry.credentialId !== credentialId);
        });
        await this.clearSecret(credentialId);
    }
    async secretFor(credentialRef) {
        if (credentialRef === null)
            return undefined;
        const state = await this.store.read();
        const meta = state.credentials.find(entry => entry.credentialId === credentialRef);
        if (meta === undefined)
            throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialRef}`);
        if (meta.type !== 'https')
            return undefined;
        const secret = await this.readSecret(credentialRef);
        if (secret === undefined)
            return undefined;
        return { username: meta.username ?? 'git', secret };
    }
    async storeSystemLogin(credentialId, username, secret) {
        await this.setSecret(credentialId, secret);
        const nextUsername = username === null ? '' : username.trim();
        if (nextUsername === '')
            return;
        const state = await this.store.read();
        const current = state.credentials.find(entry => entry.credentialId === credentialId);
        if (current === undefined || current.username === nextUsername)
            return;
        await this.store.mutate((draft) => {
            const index = draft.credentials.findIndex(entry => entry.credentialId === credentialId);
            if (index === -1)
                return;
            const entry = draft.credentials[index];
            draft.credentials[index] = { ...entry, username: nextUsername, updatedAt: nowIso() };
        });
    }
    /**
     * Try the system Git credential helper (GUI/terminal as configured by Git)
     * for an HTTPS credential and store the returned token through the DSH
     * credentials service. Never returns or logs the password.
     */
    async loginWithSystemGit(credentialId, stateDir, signal) {
        try {
            const state = await this.store.read();
            const meta = state.credentials.find(entry => entry.credentialId === credentialId);
            if (meta === undefined)
                return loginFailure('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialId}`);
            if (meta.type !== 'https') {
                return loginFailure('WIKI_INVALID_INPUT', 'system Git login is only available for HTTPS credentials; SSH uses ssh-agent');
            }
            if (meta.host === null || meta.host.trim() === '') {
                return loginFailure('WIKI_INVALID_INPUT', 'Git server address is required for system Git login; edit the credential and fill it in first');
            }
            let host;
            try {
                host = normalizeCredentialHost(meta.host) ?? '';
            }
            catch (error) {
                return loginFailure(errorCode(error), errorMessage(error));
            }
            if (host === '')
                return loginFailure('WIKI_INVALID_INPUT', 'Git server address is required for system Git login');
            // Use a private directory and stop repository discovery before the
            // plugin stateDir: a parent worktree's local config must not decide
            // which credential helper runs.
            const loginDir = join(stateDir, 'git-login');
            await mkdir(loginDir, { recursive: true, mode: 0o700 });
            const request = ['protocol=https', `host=${host}`];
            if (meta.username !== null && meta.username.trim() !== '')
                request.push(`username=${meta.username.trim()}`);
            const result = await runGit(['credential', 'fill'], {
                cwd: loginDir,
                input: [...request, '', ''].join('\n'),
                timeoutMs: 120_000,
                env: {
                    GIT_TERMINAL_PROMPT: '1',
                    GCM_INTERACTIVE: 'always',
                    GIT_CEILING_DIRECTORIES: stateDir,
                },
                ...(signal === undefined ? {} : { signal }),
            });
            const parsed = parseCredentialFill(result.stdout.toString('utf8'));
            if (parsed.password === undefined || parsed.password === '') {
                return loginFailure('WIKI_AUTH_FAILED', 'system Git credential helper did not provide an access token');
            }
            await this.storeSystemLogin(credentialId, parsed.username ?? null, parsed.password);
            return { ok: true, message: 'system Git login completed; the credential was saved' };
        }
        catch (error) {
            return loginFailure(errorCode(error), redactText(errorMessage(error)));
        }
    }
}
//# sourceMappingURL=credentials.js.map