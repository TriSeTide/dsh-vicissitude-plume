/**
 * Read-only knowledge-graph model for one Wiki branch HEAD.
 * Nodes are parsed pages (active plus optionally archived); edges come from
 * `[[pageId|label]]` wiki links plus page-to-source ownership. The graph is
 * derived from the same Git snapshot as browsing and never writes state.
 * @module @trisetide/vicissitude-plume/wiki/graph
 */
import type { RepoManager } from '../repo/manager.ts';
import { type RepoSnapshot } from './snapshot.ts';
/** One page node in the graph. */
export interface GraphNode {
    readonly pageId: string;
    readonly title: string;
    readonly path: string;
    readonly kind: string | null;
    readonly status: string;
    readonly aliases: readonly string[];
    /** Number of distinct linked neighbors (in + out). */
    readonly degree: number;
    readonly inDegree: number;
    readonly outDegree: number;
    /** Number of distinct existing pages this page links to. */
    readonly linkCount: number;
    /** Number of distinct existing pages that link here. */
    readonly backlinkCount: number;
    readonly sourceCount: number;
    /** True when this page has no wiki-link neighbor in the visible graph. */
    readonly orphan: boolean;
}
/** One directed wiki-link edge between existing visible pages. */
export interface GraphLink {
    readonly source: string;
    readonly target: string;
    readonly label: string;
}
/** One page-to-source ownership relation for the source overlay. */
export interface GraphSourceLink {
    readonly pageId: string;
    readonly sourceId: string;
    readonly available: boolean;
}
/** Counts of nodes by kind (null folded to `unknown`). */
export interface GraphKindCount {
    readonly kind: string;
    readonly count: number;
}
/** Complete graph payload for a branch HEAD. */
export interface WikiGraph {
    readonly repoId: string;
    readonly branch: string;
    readonly head: string;
    readonly availableBranches: readonly string[];
    readonly includeArchived: boolean;
    readonly nodes: readonly GraphNode[];
    readonly links: readonly GraphLink[];
    readonly sourceLinks: readonly GraphSourceLink[];
    readonly kinds: readonly GraphKindCount[];
    readonly stats: {
        readonly pageCount: number;
        readonly linkCount: number;
        readonly orphanCount: number;
        readonly sourceCount: number;
    };
}
/** Optional graph request filters. */
export interface GraphInput {
    readonly branch?: unknown;
    readonly includeArchived?: unknown;
    readonly kind?: unknown;
}
/** Build graph nodes, directed links, and source relations from an already loaded snapshot. */
export declare function buildGraphFromSnapshot(snapshot: RepoSnapshot, includeArchived: boolean): {
    nodes: GraphNode[];
    links: GraphLink[];
    sourceLinks: GraphSourceLink[];
    kinds: GraphKindCount[];
    stats: {
        pageCount: number;
        linkCount: number;
        orphanCount: number;
        sourceCount: number;
    };
};
/** Read-only graph service facade over the Git snapshot. */
export declare class GraphService {
    private readonly manager;
    constructor(manager: RepoManager);
    /** Build the graph for one repository branch (default branch when omitted). */
    graph(repoId: string, input?: GraphInput, signal?: AbortSignal): Promise<WikiGraph>;
}
//# sourceMappingURL=graph.d.ts.map