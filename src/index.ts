/**
 * Host entry of @trisetide/vicissitude-plume.
 *
 * Mounts one generic multi-repository LLM Wiki service: repository
 * configuration, Git credentials, session selection/inheritance, five global
 * model tools, Markdown+Git storage with a derived SQLite cache, and the
 * read-only browser/settings Remote surface. No ElyH plugin is required.
 * @module @trisetide/vicissitude-plume
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { VicissitudePlumeService } from './service.ts'

/** Cordis plugin name. */
export const name = 'vicissitude-plume'

/** Prerequisite host services. All other services are optional and resolved lazily. */
export const inject = ['tools', 'systemPrompt']

/** Host configuration of the bundle row. */
export interface Config {
  /** Absolute plugin state directory under the harness home. */
  stateDir: string
}

/** Validation and defaults for {@link Config}. */
export const Config: z<Config> = z.object({
  stateDir: z.string().required(),
})

/**
 * Mount the service and register its global tools and session gate.
 * @param ctx - Host context carrying tools and optional credentials/sessions.
 * @param config - plugin state directory.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  if (typeof config.stateDir !== 'string' || config.stateDir.trim() === '') {
    throw new Error('vicissitude-plume: stateDir must be an absolute directory')
  }
  const service = new VicissitudePlumeService(ctx, { stateDir: config.stateDir })
  await service.init()
}

export { VicissitudePlumeService } from './service.ts'
export { WIKI_TOOL_NAMES, WIKI_TOOL_NAME_ZH } from './types.ts'
export { DEFAULT_WIKI_MEMORY_PROMPT, MAX_WIKI_MEMORY_PROMPT_LENGTH } from './prompt.ts'
export type { RepositoryPrompt } from './types.ts'
export { WikiError } from './errors.ts'
