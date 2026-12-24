/**
 * Read-only Wiki operations on top of the Git snapshot plus lint and page
 * browsing. The search cache is the only derived data this service touches.
 * @module @trisetide/vicissitude-plume/wiki/service
 */
import type { RepoManager } from '../repo/manager.ts';
import type { SearchInput, SearchResponse, SearchService } from './search.ts';
export interface ReadInput {
    readonly ref?: unknown;
    readonly revision?: unknown;
    readonly offset?: unknown;
    readonly limit?: unknown;
    readonly branch?: unknown;
}
export interface HistoryInput {
    readonly pageId?: unknown;
    readonly limit?: unknown;
    readonly offset?: unknown;
    readonly branch?: unknown;
}
export interface PageSummary {
    readonly pageId: string;
    readonly path: string;
    readonly title: string;
    readonly kind: string | null;
    readonly status: string;
    readonly revision: string;
    readonly aliases: readonly string[];
    readonly sources: readonly string[];
}
/** Wiki read/history/lint/list facade. */
export declare class WikiService {
    private readonly manager;
    private readonly searchService;
    constructor(manager: RepoManager, searchService: SearchService);
    search(repoId: string, input: SearchInput, signal?: AbortSignal): Promise<SearchResponse>;
    listPages(repoId: string, includeArchived?: boolean, branch?: unknown, signal?: AbortSignal): Promise<{
        repoId: string;
        branch: string;
        head: string;
        availableBranches: string[];
        pages: PageSummary[];
    }>;
    private readPageAtRevision;
    private readSource;
    /** Read a page or a source by id, with bounded body slicing and optional old revision. */
    read(repoId: string, input: ReadInput, signal?: AbortSignal): Promise<{
        status: import("./pages.ts").PageStatus;
        aliases: readonly string[];
        revision: string;
        currentRevision: string;
        isCurrent: boolean;
        body: string;
        offset: number;
        totalChars: number;
        truncated: boolean;
        nextOffset: number | null;
        links: {
            pageId: string;
            label: string;
            exists: boolean;
            title: string | null;
            status: string | null;
        }[];
        backlinks: {
            pageId: string;
            title: string;
            path: string;
            label: string;
        }[];
        invalidLinks: readonly string[];
        sources: {
            sourceId: string;
            available: boolean;
            rawPath: string | null;
        }[];
        pageKind?: string;
        kind: "page";
        branch: string;
        pageId: string;
        title: string;
        path: string;
    } | {
        branch: string;
        offset: number;
        totalChars: number;
        truncated: boolean;
        nextOffset: number | null;
        content?: string;
        kind: "source";
        sourceId: string;
        source: Record<string, unknown>;
        rawPath: string | null;
        rawAvailable: boolean;
    }>;
    /** Return the Git commit chain of one page with diff summaries and old revisions. */
    history(repoId: string, input: HistoryInput, signal?: AbortSignal): Promise<{
        repoId: string;
        branch: string;
        pageId: string;
        path: string;
        versions: {
            changeSetId: string;
            revision: string | null;
            previousRevision: string | null;
            timestamp: number;
            isoTime: string;
            authorName: string;
            authorEmail: string;
            actorSession: string | null;
            subject: string;
            note: string | null;
            diff: string;
            isCurrent: boolean;
        }[];
        total: number;
        offset: number;
        limit: number;
        hasMore: boolean;
    }>;
    /** Structural lint plus read-only advisory candidates. Never edits pages. */
    lint(repoId: string, branch?: unknown, signal?: AbortSignal): Promise<{
        repoId: string;
        branch: string;
        head: string;
        availableBranches: string[];
        ok: boolean;
        issues: {
            code: string;
            severity: "error" | "warning" | "info";
            pageId?: string;
            path?: string;
            message: string;
        }[];
        advisory: {
            code: string;
            pageId?: string;
            path?: string;
            message: string;
        }[];
        counts: Record<string, number>;
        index: {
            exists: boolean;
            fresh: boolean;
            pages: number;
            builtAt: string | null;
        } | null;
        pageCount: number;
        sourceCount: number;
    }>;
}
//# sourceMappingURL=service.d.ts.map