/**
 * Read the optional Git-tracked short index overview from the selected
 * repository's default-branch HEAD. Nothing is cached or written to state.
 * @module @trisetide/vicissitude-plume/wiki/overview
 */
import type { RepositoryRecord } from '../types.ts';
/** Repository-relative path of the optional overview page. */
export declare const WIKI_OVERVIEW_PATH = "wiki/overview.md";
/**
 * Return the active overview page body at the repository default-branch HEAD.
 * Missing, archived, malformed, empty, or unreadable overviews contribute no
 * text; failures never break prompt assembly.
 * @param record - repository whose default branch supplies the overview.
 * @returns the untruncated Markdown body, or an empty string.
 */
export declare function readWikiOverview(record: RepositoryRecord): Promise<string>;
//# sourceMappingURL=overview.d.ts.map