/**
 * Git credential profiles. Metadata (id, display name, type, username) lives
 * in plugin state; the secret itself only ever lives in the DSH credentials
 * service. No secret is returned to the Client or written to a file or log.
 * @module @trisetide/vicissitude-plume/repo/credentials
 */
import { randomUUID } from 'node:crypto';
import { credentialKey } from '@deepseek-ai/dsh-credentials';
import { WikiError } from "../errors.js";
import { nowIso } from "../state.js";
export const CREDENTIAL_SCOPE = 'vicissitude-plume';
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
        const credentialId = `cred-${randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const now = nowIso();
        const meta = {
            credentialId,
            name,
            type: input.type,
            username: input.username === undefined || input.username === null || input.username.trim() === '' ? null : input.username.trim(),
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
                username: input.username === undefined || input.username === null || input.username.trim() === '' ? null : input.username.trim(),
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
}
//# sourceMappingURL=credentials.js.map