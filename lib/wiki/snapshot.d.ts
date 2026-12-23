/**
 * Read a coherent snapshot of one repository revision: every Markdown page
 * under wiki/ plus source metadata under sources/. Git is the sole authority.
 * @module @trisetide/vicissitude-plume/wiki/snapshot
 */
import type { RepoManager } from '../repo/manager.ts';
import { type WikiPage } from './pages.ts';
export interface SourceRecord {
    readonly sourceId: string;
    readonly data: Record<string, unknown>;
    readonly rawPath: string | null;
}
export interface RepoSnapshot {
    readonly head: string;
    readonly pages: readonly WikiPage[];
    readonly byId: ReadonlyMap<string, WikiPage>;
    readonly byPath: ReadonlyMap<string, WikiPage>;
    readonly sources: ReadonlyMap<string, SourceRecord>;
    readonly sourceErrors: ReadonlyMap<string, string>;
    readonly treePaths: ReadonlySet<string>;
}
/** Parse one source JSON file; returns undefined when malformed. */
export declare function parseSourceRecord(sourceId: string, text: string): {
    record?: SourceRecord;
    error?: string;
};
/** Load all pages and source metadata at an explicit commit (callers resolve the branch HEAD first). */
export declare function loadSnapshot(manager: RepoManager, repoId: string, ref: string, signal?: AbortSignal): Promise<RepoSnapshot>;
/** Resolve a source's raw snapshot path and verify it stays inside the repository tree. */
export declare function resolveRawPath(record: SourceRecord, snapshot: RepoSnapshot): string | undefined;
//# sourceMappingURL=snapshot.d.ts.map