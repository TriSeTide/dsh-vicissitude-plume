/**
 * The five ordinary global Wiki tools. Every tool resolves the calling
 * Session at step start through its pinned binding; only wiki_commit writes.
 * All five accept an optional `branch`; omitted means the repository's
 * default branch. wiki_commit accepts `createBranch` to create a new branch
 * from the default branch HEAD (never automatic).
 * @module @trisetide/vicissitude-plume/tools
 */
import { type ToolDefinition } from '@deepseek-ai/dsh-tools';
import { WikiError } from './errors.ts';
import type { VicissitudePlumeService } from './service.ts';
/** Build the five global-tool definitions for one service instance. */
export declare function defineWikiTools(service: VicissitudePlumeService): ToolDefinition[];
export { WikiError };
//# sourceMappingURL=tools.d.ts.map