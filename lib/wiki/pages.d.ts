/**
 * Markdown page vocabulary: frontmatter subset, pageId identity, wiki links,
 * safe wiki path validation, and the llm-wiki.json format marker.
 * @module @trisetide/vicissitude-plume/wiki/pages
 */
export type PageStatus = 'active' | 'archived';
export interface PageMeta {
    readonly pageId: string;
    readonly title: string;
    readonly kind?: string;
    readonly aliases: readonly string[];
    readonly status: PageStatus;
    readonly sources: readonly string[];
}
export interface WikiPage {
    readonly path: string;
    readonly blob: string;
    readonly meta: PageMeta;
    readonly body: string;
}
export interface WikiLink {
    readonly pageId: string;
    readonly label: string;
    readonly start: number;
    readonly end: number;
    readonly raw: string;
}
export interface LinkParseResult {
    readonly links: readonly WikiLink[];
    readonly invalid: readonly string[];
}
/** Generate one stable page identity. */
export declare function newPageId(): string;
/** Validate the tracked Wiki format marker at the repository root. */
export declare function parseWikiFormat(text: string): {
    ok: true;
} | {
    ok: false;
    error: string;
};
export declare const WIKI_FORMAT_JSON = "{\n  \"format\": \"llm-wiki\",\n  \"version\": 1\n}\n";
/** Normalize and validate a page path under wiki/. */
export declare function normalizeWikiPath(input: string): {
    ok: true;
    path: string;
} | {
    ok: false;
    error: string;
};
/** Normalize a path relative to the repository root (sources and raw references). */
export declare function normalizeRepoPath(input: string): {
    ok: true;
    path: string;
} | {
    ok: false;
    error: string;
};
/** Split one Markdown document into its YAML-subset frontmatter and body. */
export declare function splitFrontmatter(content: string): {
    fields: Record<string, unknown>;
    body: string;
} | undefined;
/** Parse one page file into metadata and body, or explain why it is invalid. */
export declare function parsePage(content: string, path: string, blob: string): {
    ok: true;
    page: WikiPage;
} | {
    ok: false;
    error: string;
};
/** Serialize metadata and body into the canonical frontmatter representation. */
export declare function serializePage(meta: PageMeta, body: string): string;
/** Parse all [[pageId|label]] links and report malformed wiki links. */
export declare function parseLinks(body: string): LinkParseResult;
/** Compact visible summary of a Markdown body (no parsing dependencies). */
export declare function excerptBody(body: string, query: string, length?: number): string;
//# sourceMappingURL=pages.d.ts.map