/**
 * The five ordinary global Wiki tools. Every tool resolves the calling
 * Session at step start through its pinned binding; only wiki_commit writes.
 * All five accept an optional `branch`; omitted means the repository's
 * default branch. wiki_commit accepts `createBranch` to create a new branch
 * from the default branch HEAD (never automatic).
 * @module @trisetide/vicissitude-plume/tools
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { WikiError } from "./errors.js";
import { MAX_WIKI_COMMIT_OPERATIONS } from "./types.js";
const OUTPUT = {
    schema: { type: 'json' },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
};
const BRANCH_PARAMETER = {
    type: 'string',
    description: 'Optional target local branch name. Omit to use the repository default branch. Reads use this branch\'s HEAD snapshot; branch names are validated with git check-ref-format and can never be a revision.',
};
const OPERATION_OBJECT = {
    type: 'object',
    additionalProperties: true,
    properties: {
        op: { type: 'string', required: true, enum: ['create', 'revise', 'archive', 'restore', 'createSource'], description: 'create a page, revise its body, archive it, restore it, or createSource to add an immutable source record.' },
        pageId: { type: 'string', description: 'Existing pageId for revise/archive/restore.' },
        baseRevision: { type: 'string', description: 'Required Git blob OID of the page read before editing (revise/archive/restore).' },
        tempKey: { type: 'string', description: 'Batch-local key for a create; link to it with [[~tempKey|label]].' },
        title: { type: 'string', description: 'Required for create; optional new title for revise.' },
        kind: { type: 'string', description: 'Optional open label such as topic, index, or note.' },
        path: { type: 'string', description: 'Required for create: path under wiki/ ending in .md.' },
        body: { type: 'string', description: 'Full Markdown body for create/revise.' },
        aliases: { type: 'array', items: { type: 'string' }, description: 'Aliases unique across the repository.' },
        sourceRefs: { type: 'array', items: { type: 'string' }, description: 'Source IDs under sources/ that must exist at the target branch HEAD or be created by a createSource in the same batch.' },
        sourceId: { type: 'string', description: 'Required for createSource: unique immutable source ID of 1-128 letters, digits, dots, underscores or hyphens, starting with a letter or digit.' },
        record: { type: 'object', additionalProperties: true, description: 'Required for createSource: JSON metadata object stored at sources/<sourceId>.json. A rawPath field, if present, must be a relative path under raw/.' },
        rawContent: { type: 'string', description: 'Optional for createSource: UTF-8 raw snapshot text written to record.rawPath in the same commit. Omit when that raw path already exists at HEAD.' },
    },
};
function hasToolStep(exec) {
    return exec.toolStep !== undefined;
}
function sessionOf(exec) {
    return exec.agent?.session.id;
}
/** PTC preserves only Error.message, so carry stable code/details in model-facing text too. */
function exposeToolError(error) {
    if (error instanceof WikiError) {
        const details = Object.keys(error.details).length === 0 ? '' : ` details=${JSON.stringify(error.details)}`;
        throw new WikiError(error.code, `[${error.code}] ${error.message}${details}`, { details: error.details, cause: error });
    }
    throw error;
}
/** Build the five global-tool definitions for one service instance. */
export function defineWikiTools(service) {
    return [
        defineTool({
            name: 'wiki_search',
            host: 'independent',
            description: 'Search one branch of the current Session\'s selected Wiki repository for candidate pages. Pass branch to choose a local branch; omit it for the repository default branch. Returns pageId, branch, head, title, revision, short snippet, and match reason only; it never returns whole pages or composes answers. Read candidates with wiki_read.',
            parameters: {
                query: { type: 'string', required: true, description: 'Words or phrase to find in titles, aliases, and page bodies.' },
                branch: BRANCH_PARAMETER,
                kind: { type: 'string', description: 'Optional open kind label filter.' },
                includeArchived: { type: 'boolean', description: 'Include archived pages when true (default false).' },
                limit: { type: 'number', description: 'Maximum candidates to return, 1-50 (default 10).' },
                after: { type: 'string', description: 'Optional ISO 8601 date: only pages last changed at or after it.' },
                before: { type: 'string', description: 'Optional ISO 8601 date: only pages last changed at or before it.' },
            },
            output: OUTPUT,
            execute: async (args, exec) => {
                try {
                    exec.signal.throwIfAborted();
                    return await service.toolSearch(sessionOf(exec), hasToolStep(exec), {
                        query: args.query,
                        ...(args.branch === undefined ? {} : { branch: args.branch }),
                        ...(args.kind === undefined ? {} : { kind: args.kind }),
                        ...(args.includeArchived === undefined ? {} : { includeArchived: args.includeArchived }),
                        ...(args.limit === undefined ? {} : { limit: args.limit }),
                        ...(args.after === undefined ? {} : { after: args.after }),
                        ...(args.before === undefined ? {} : { before: args.before }),
                    }, exec.signal);
                }
                catch (error) {
                    return exposeToolError(error);
                }
            },
        }),
        defineTool({
            name: 'wiki_read',
            host: 'independent',
            description: 'Read a Wiki page or source record from one branch (default: the repository default branch): Markdown body, current revision, links/backlinks, source references, and optional raw snapshot. Pass branch to read another local branch\'s HEAD; if revision is also given it keeps its old commit/blob reading semantics within that branch context. Bounded continuation by offset/limit. Read-only.',
            parameters: {
                ref: { type: 'string', required: true, description: 'pageId or sourceId to read.' },
                branch: BRANCH_PARAMETER,
                revision: { type: 'string', description: 'Optional older Git commit or blob OID of the page.' },
                offset: { type: 'number', description: 'Character offset into the body/content (default 0).' },
                limit: { type: 'number', description: 'Maximum characters to return, 1-40000 (default 12000).' },
            },
            output: OUTPUT,
            execute: async (args, exec) => {
                try {
                    exec.signal.throwIfAborted();
                    return await service.toolRead(sessionOf(exec), hasToolStep(exec), {
                        ref: args.ref,
                        ...(args.branch === undefined ? {} : { branch: args.branch }),
                        ...(args.revision === undefined ? {} : { revision: args.revision }),
                        ...(args.offset === undefined ? {} : { offset: args.offset }),
                        ...(args.limit === undefined ? {} : { limit: args.limit }),
                    }, exec.signal);
                }
                catch (error) {
                    return exposeToolError(error);
                }
            },
        }),
        defineTool({
            name: 'wiki_commit',
            host: 'independent',
            description: 'Commit a non-empty batch of Wiki operations (create, revise, archive, restore pages; createSource for immutable sources) as exactly one Git commit on the target branch. A batch accepts at most 200 operations. Pass branch to choose a local branch; omit it for the repository default branch. Branches are never created automatically: when branch does not exist, the call fails with the available branch list unless createBranch is true together with an explicit branch; createBranch then creates that missing branch from the default branch HEAD and commits (an already existing branch with createBranch true is an error). The only write tool. Every revised/archived/restored page needs its current blob baseRevision; a stale revision rejects the whole batch. Same idempotencyKey retries return the original commit.',
            parameters: {
                idempotencyKey: { type: 'string', required: true, description: 'Caller-generated stable key for this logical commit; reuse it on retry.' },
                operations: { type: 'array', required: true, items: OPERATION_OBJECT, description: `Non-empty batch of at most ${String(MAX_WIKI_COMMIT_OPERATIONS)} operations: page operations or createSource; at most one page operation per page.` },
                note: { type: 'string', description: 'Optional single-line change note stored in the commit message.' },
                branch: BRANCH_PARAMETER,
                createBranch: { type: 'boolean', description: 'When true, create the explicitly named branch from the default branch HEAD and commit to it. Requires branch and fails if that branch already exists; default false/omitted never auto-creates.' },
            },
            output: OUTPUT,
            execute: async (args, exec) => {
                try {
                    exec.signal.throwIfAborted();
                    return await service.toolCommit(sessionOf(exec), hasToolStep(exec), {
                        idempotencyKey: args.idempotencyKey,
                        operations: args.operations,
                        ...(args.note === undefined ? {} : { note: args.note }),
                        ...(args.branch === undefined ? {} : { branch: args.branch }),
                        ...(args.createBranch === undefined ? {} : { createBranch: args.createBranch }),
                    }, exec.signal);
                }
                catch (error) {
                    return exposeToolError(error);
                }
            },
        }),
        defineTool({
            name: 'wiki_history',
            host: 'independent',
            description: 'List the Git change chain of one Wiki page on one branch (default: the repository default branch): commit, previous/current blob revision, time, author Session, subject, and unified diff. Pass branch to inspect another local branch\'s history. Paginated by offset/limit; read old bodies with wiki_read using the revision. Read-only.',
            parameters: {
                pageId: { type: 'string', required: true, description: 'The pageId whose history to read.' },
                branch: BRANCH_PARAMETER,
                limit: { type: 'number', description: 'Maximum versions to return, 1-50 (default 20).' },
                offset: { type: 'number', description: 'Version offset for pagination (default 0).' },
            },
            output: OUTPUT,
            execute: async (args, exec) => {
                try {
                    exec.signal.throwIfAborted();
                    return await service.toolHistory(sessionOf(exec), hasToolStep(exec), {
                        pageId: args.pageId,
                        ...(args.branch === undefined ? {} : { branch: args.branch }),
                        ...(args.limit === undefined ? {} : { limit: args.limit }),
                        ...(args.offset === undefined ? {} : { offset: args.offset }),
                    }, exec.signal);
                }
                catch (error) {
                    return exposeToolError(error);
                }
            },
        }),
        defineTool({
            name: 'wiki_lint',
            host: 'independent',
            description: 'Report structural Wiki issues on one branch (default: the repository default branch): dangling/invalid links, missing sources, duplicate aliases, index omissions, and stale/missing search cache. Pass branch to lint another local branch. Always includes the target branch, head and availableBranches so other branches can be discovered; also returns read-only advisory candidates. Never edits pages.',
            parameters: {
                branch: BRANCH_PARAMETER,
            },
            output: OUTPUT,
            execute: async (args, exec) => {
                try {
                    exec.signal.throwIfAborted();
                    return await service.toolLint(sessionOf(exec), hasToolStep(exec), {
                        ...(args.branch === undefined ? {} : { branch: args.branch }),
                    }, exec.signal);
                }
                catch (error) {
                    return exposeToolError(error);
                }
            },
        }),
    ];
}
export { WikiError };
//# sourceMappingURL=tools.js.map