/**
 * Per-repository derived search cache: .cache/llm-wiki/search.sqlite.
 * Each local branch keeps its own database: the repository default branch
 * keeps the legacy `.cache/llm-wiki/search.sqlite` path and other branches
 * live under `.cache/llm-wiki/branches/<slug>-<hash>/search.sqlite`, so one
 * branch's snapshot never answers another branch's search.
 * The database is disposable and rebuilt from the target branch HEAD
 * Markdown whenever it is missing, corrupt, or behind that branch's HEAD.
 * Failures report `index degraded` rather than an empty Wiki.
 * @module @trisetide/vicissitude-plume/wiki/search
 */
import type { RepoManager } from '../repo/manager.ts';
export interface SearchInput {
    readonly query: string;
    readonly kind?: string;
    readonly includeArchived?: boolean;
    readonly limit?: number;
    readonly after?: string;
    readonly before?: string;
    /** Target local branch; omitted uses the repository default branch. */
    readonly branch?: string;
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
    readonly branch: string;
    readonly head: string;
    readonly query: string;
    readonly items: readonly SearchItem[];
    readonly total: number;
    readonly index: {
        readonly status: 'fresh' | 'rebuilt';
    };
}
export interface CacheInspection {
    readonly branch: string;
    readonly exists: boolean;
    readonly fresh: boolean;
    readonly head: string | null;
    readonly builtAt: string | null;
    readonly pages: number;
    readonly error?: string;
}
/** Locate the cache directory of a working tree. */
export declare function cacheDirFor(localPath: string): string;
/** Cache file for one branch: the default branch keeps the legacy path. */
export declare function searchCachePath(localPath: string, branch: string, defaultBranch: string): string;
/** Search cache service. */
export declare class SearchService {
    private readonly manager;
    constructor(manager: RepoManager);
    private rebuild;
    private ensureFreshAt;
    /** Ensure one branch's cache is at that branch's HEAD; omitted branch uses the default branch. */
    ensureFresh(repoId: string, branch?: string, signal?: AbortSignal): Promise<{
        branch: string;
        head: string;
        status: 'fresh' | 'rebuilt';
        builtAt: string;
        pages: number;
    }>;
    /** Non-mutating cache inspection for lint and views, scoped to one branch. */
    inspectCache(repoId: string, branch?: string, signal?: AbortSignal): Promise<CacheInspection>;
    private queryCandidates;
    private queryLikeFallback;
    private lastModified;
    /** Search the target branch HEAD index for candidate pages (never whole pages). */
    search(repoId: string, input: SearchInput, signal?: AbortSignal): Promise<SearchResponse>;
}
//# sourceMappingURL=search.d.ts.map