/**
 * The five ordinary global Wiki tools. Every tool resolves the calling
 * Session at step start through its pinned binding; only wiki_commit writes.
 * @module @trisetide/vicissitude-plume/tools
 */

import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { WikiError } from './errors.ts'
import type { VicissitudePlumeService } from './service.ts'

const OUTPUT = {
  schema: { type: 'json' as const },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
}

const OPERATION_OBJECT = {
  type: 'object' as const,
  additionalProperties: true,
  properties: {
    op: { type: 'string' as const, required: true as const, enum: ['create', 'revise', 'archive', 'restore'], description: 'create a page, revise its body, archive it, or restore it.' },
    pageId: { type: 'string' as const, description: 'Existing pageId for revise/archive/restore.' },
    baseRevision: { type: 'string' as const, description: 'Required Git blob OID of the page read before editing (revise/archive/restore).' },
    tempKey: { type: 'string' as const, description: 'Batch-local key for a create; link to it with [[~tempKey|label]].' },
    title: { type: 'string' as const, description: 'Required for create; optional new title for revise.' },
    kind: { type: 'string' as const, description: 'Optional open label such as topic, index, or note.' },
    path: { type: 'string' as const, description: 'Required for create: path under wiki/ ending in .md.' },
    body: { type: 'string' as const, description: 'Full Markdown body for create/revise.' },
    aliases: { type: 'array' as const, items: { type: 'string' as const }, description: 'Aliases unique across the repository.' },
    sourceRefs: { type: 'array' as const, items: { type: 'string' as const }, description: 'Source IDs under sources/ that must exist at HEAD.' },
  },
}

function hasToolStep(exec: { readonly toolStep?: unknown }): boolean {
  return exec.toolStep !== undefined
}

function sessionOf(exec: { readonly agent?: { readonly session: { readonly id: string } } }): string | undefined {
  return exec.agent?.session.id
}

/** Build the five global-tool definitions for one service instance. */
export function defineWikiTools(service: VicissitudePlumeService): ToolDefinition[] {
  return [
    defineTool({
      name: 'wiki_search',
      host: 'independent',
      description: 'Search the current Session\'s selected Wiki repository for candidate pages. Returns pageId, title, revision, short snippet, and match reason only; it never returns whole pages or composes answers. Read candidates with wiki_read.',
      parameters: {
        query: { type: 'string', required: true, description: 'Words or phrase to find in titles, aliases, and page bodies.' },
        kind: { type: 'string', description: 'Optional open kind label filter.' },
        includeArchived: { type: 'boolean', description: 'Include archived pages when true (default false).' },
        limit: { type: 'number', description: 'Maximum candidates to return, 1-50 (default 10).' },
        after: { type: 'string', description: 'Optional ISO 8601 date: only pages last changed at or after it.' },
        before: { type: 'string', description: 'Optional ISO 8601 date: only pages last changed at or before it.' },
      },
      output: OUTPUT,
      execute: async (args, exec) => {
        exec.signal.throwIfAborted()
        return await service.toolSearch(sessionOf(exec), hasToolStep(exec), {
          query: args.query,
          ...(args.kind === undefined ? {} : { kind: args.kind }),
          ...(args.includeArchived === undefined ? {} : { includeArchived: args.includeArchived }),
          ...(args.limit === undefined ? {} : { limit: args.limit }),
          ...(args.after === undefined ? {} : { after: args.after }),
          ...(args.before === undefined ? {} : { before: args.before }),
        }, exec.signal) as never
      },
    }),
    defineTool({
      name: 'wiki_read',
      host: 'independent',
      description: 'Read a Wiki page (Markdown body, current revision, links/backlinks, source references) or a source record with its raw snapshot by pageId/sourceId. Supports old commit or blob revisions and bounded continuation by offset/limit. Read-only.',
      parameters: {
        ref: { type: 'string', required: true, description: 'pageId or sourceId to read.' },
        revision: { type: 'string', description: 'Optional older Git commit or blob OID of the page.' },
        offset: { type: 'number', description: 'Character offset into the body/content (default 0).' },
        limit: { type: 'number', description: 'Maximum characters to return, 1-40000 (default 12000).' },
      },
      output: OUTPUT,
      execute: async (args, exec) => {
        exec.signal.throwIfAborted()
        return await service.toolRead(sessionOf(exec), hasToolStep(exec), {
          ref: args.ref,
          ...(args.revision === undefined ? {} : { revision: args.revision }),
          ...(args.offset === undefined ? {} : { offset: args.offset }),
          ...(args.limit === undefined ? {} : { limit: args.limit }),
        }, exec.signal) as never
      },
    }),
    defineTool({
      name: 'wiki_commit',
      host: 'independent',
      description: 'Commit a non-empty batch of Wiki page operations (create, revise, archive, restore) as exactly one Git commit. The only write tool. Every revised/archived/restored page needs its current blob baseRevision; a stale revision rejects the whole batch. Same idempotencyKey retries return the original commit.',
      parameters: {
        idempotencyKey: { type: 'string', required: true, description: 'Caller-generated stable key for this logical commit; reuse it on retry.' },
        operations: { type: 'array', required: true, items: OPERATION_OBJECT, description: 'Non-empty batch; at most one operation per page.' },
        note: { type: 'string', description: 'Optional single-line change note stored in the commit message.' },
      },
      output: OUTPUT,
      execute: async (args, exec) => {
        exec.signal.throwIfAborted()
        return await service.toolCommit(sessionOf(exec), hasToolStep(exec), {
          idempotencyKey: args.idempotencyKey,
          operations: args.operations,
          ...(args.note === undefined ? {} : { note: args.note }),
        }, exec.signal) as never
      },
    }),
    defineTool({
      name: 'wiki_history',
      host: 'independent',
      description: 'List the Git change chain of one Wiki page by pageId: commit, previous/current blob revision, time, author Session, subject, and unified diff. Paginated by offset/limit; read old bodies with wiki_read using the revision. Read-only.',
      parameters: {
        pageId: { type: 'string', required: true, description: 'The pageId whose history to read.' },
        limit: { type: 'number', description: 'Maximum versions to return, 1-50 (default 20).' },
        offset: { type: 'number', description: 'Version offset for pagination (default 0).' },
      },
      output: OUTPUT,
      execute: async (args, exec) => {
        exec.signal.throwIfAborted()
        return await service.toolHistory(sessionOf(exec), hasToolStep(exec), {
          pageId: args.pageId,
          ...(args.limit === undefined ? {} : { limit: args.limit }),
          ...(args.offset === undefined ? {} : { offset: args.offset }),
        }, exec.signal) as never
      },
    }),
    defineTool({
      name: 'wiki_lint',
      host: 'independent',
      description: 'Report structural Wiki issues in the selected repository: dangling/invalid links, missing sources, duplicate aliases, index omissions, and stale/missing search cache. Also returns read-only advisory candidates. Never edits pages.',
      parameters: {},
      output: OUTPUT,
      execute: async (_args, exec) => {
        exec.signal.throwIfAborted()
        return await service.toolLint(sessionOf(exec), hasToolStep(exec), exec.signal) as never
      },
    }),
  ]
}

export { WikiError }