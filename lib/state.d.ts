/**
 * Atomic, secret-free plugin state documents under the plugin stateDir.
 *
 * Files: repositories.json, credentials.json, session-bindings.json,
 * workspace-defaults.json, and git-identity.json. One serialized queue owns
 * every mutation so bindings and workspace defaults never interleave.
 * @module @trisetide/vicissitude-plume/state
 */
import type { BindingEntry, CredentialMeta, GitIdentity, RepositoryRecord } from './types.ts';
export declare const DEFAULT_IDENTITY: GitIdentity;
export interface StateData {
    repositories: RepositoryRecord[];
    credentials: CredentialMeta[];
    bindings: Record<string, BindingEntry>;
    defaults: Record<string, BindingEntry>;
    identity: GitIdentity;
}
/** One serialized multi-document state store. */
export declare class StateStore {
    private readonly stateDir;
    /** Resolves after the first load (and initial file creation). */
    readonly ready: Promise<void>;
    private data;
    private queue;
    private loaded;
    constructor(stateDir: string);
    private file;
    private readJson;
    private load;
    private writeAtomic;
    private persist;
    /** Wait for the initial load and run one serialized mutation. */
    mutate(mutator: (draft: StateData) => void): Promise<StateData>;
    /** Read a detached snapshot of every state document. */
    read(): Promise<StateData>;
    /** Find one repository record. */
    repository(repoId: string): Promise<RepositoryRecord | undefined>;
}
/** Build a fresh timestamp string. */
export declare function nowIso(): string;
//# sourceMappingURL=state.d.ts.map