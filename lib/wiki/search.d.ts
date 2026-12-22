/**
 * Per-repository derived search cache: .cache/llm-wiki/search.sqlite.
 * The database is disposable and rebuilt from HEAD Markdown whenever it is
 * missing, corrupt, or behind HEAD. Failures report `index degraded` rather
 * than an empty Wiki. @module @trisetide/vicissitude-plume/wiki/search
 */
import type { RepoManager } from '../repo/manager.ts';
export interface SearchInput {
    readonly query: string;
    readonly kind?: string;
    readonly includeArchived?: boolean;
    readonly limit?: number;
    readonly after?: string;
    readonly before?: string;
}
export interface SearchItem {
    readonly pageId: string;
    readonly title: string;
    readonly path: string;
    readonly revision: string;
    readonly kind: string | null;
    readonly status: string;
    readonly aliases: readonly string[];
    readonly snippet: string;
    readonly matches: readonly string[];
    readonly score: number;
}
export interface SearchResponse {
    readonly repoId: string;
    readonly head: string;
    readonly query: string;
    readonly items: readonly SearchItem[];
    readonly total: number;
    readonly index: {
        readonly status: 'fresh' | 'rebuilt';
    };
}
export interface CacheInspection {
    readonly exists: boolean;
    readonly fresh: boolean;
    readonly head: string | null;
    readonly builtAt: string | null;
    readonly pages: number;
    readonly error?: string;
}
/** Locate the cache directory of a working tree. */
export declare function cacheDirFor(localPath: string): string;
/** Search cache service. */
export declare class SearchService {
    private readonly manager;
    constructor(manager: RepoManager);
    private rebuild;
    /** Ensure the cache is at HEAD; rebuilds when missing, corrupt, or stale. */
    ensureFresh(repoId: string, signal?: AbortSignal): Promise<{
        head: string;
        status: 'fresh' | 'rebuilt';
        builtAt: string;
        pages: number;
    }>;
    /** Non-mutating cache inspection for lint and views. */
    inspectCache(repoId: string): Promise<CacheInspection>;
    private queryCandidates;
    private queryLikeFallback;
    private lastModified;
    /** Search the current HEAD index for candidate pages (never whole pages). */
    search(repoId: string, input: SearchInput, signal?: AbortSignal): Promise<SearchResponse>;
}
//# sourceMappingURL=search.d.ts.map