/**
 * Git credential profiles. Metadata (id, display name, type, username) lives
 * in plugin state; the secret itself only ever lives in the DSH credentials
 * service. No secret is returned to the Client or written to a file or log.
 * @module @trisetide/vicissitude-plume/repo/credentials
 */
import type { Context } from '@deepseek-ai/cordis';
import type { CredentialKey, CredentialRecord } from '@deepseek-ai/dsh-credentials/types';
import { type StateStore } from '../state.ts';
import type { CredentialMeta, CredentialView } from '../types.ts';
export declare const CREDENTIAL_SCOPE = "vicissitude-plume";
export interface CredentialsPort {
    readRecord(key: CredentialKey): Promise<CredentialRecord | undefined>;
    describeRecord(key: CredentialKey): Promise<{
        readonly configured: boolean;
    }>;
    modifyRecord(key: CredentialKey, mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>): Promise<CredentialRecord | undefined>;
    deleteRecord(key: CredentialKey): Promise<void>;
}
export interface CredentialInput {
    readonly name: string;
    readonly type: 'https' | 'ssh';
    readonly username?: string | null;
    /** Optional Git server hostname or https URL; normalized before storage. */
    readonly host?: string | null;
}
/** Result of one system Git credential-helper sign-in attempt. */
export interface CredentialLoginOutcome {
    readonly ok: boolean;
    readonly message: string;
    readonly code?: string;
}
/** Host-side credential metadata and secret seam. */
export declare class CredentialService {
    private readonly ctx;
    private readonly store;
    constructor(ctx: Context, store: StateStore);
    private port;
    private key;
    private requirePort;
    hasSecret(credentialId: string): Promise<boolean>;
    readSecret(credentialId: string): Promise<string | undefined>;
    listViews(): Promise<CredentialView[]>;
    create(input: CredentialInput): Promise<CredentialMeta>;
    update(credentialId: string, input: CredentialInput): Promise<CredentialMeta>;
    setSecret(credentialId: string, secret: string): Promise<void>;
    clearSecret(credentialId: string): Promise<void>;
    delete(credentialId: string): Promise<void>;
    secretFor(credentialRef: string | null): Promise<{
        username: string;
        secret: string;
    } | undefined>;
    private storeSystemLogin;
    /**
     * Try the system Git credential helper (GUI/terminal as configured by Git)
     * for an HTTPS credential and store the returned token through the DSH
     * credentials service. Never returns or logs the password.
     */
    loginWithSystemGit(credentialId: string, stateDir: string, signal?: AbortSignal): Promise<CredentialLoginOutcome>;
}
//# sourceMappingURL=credentials.d.ts.map