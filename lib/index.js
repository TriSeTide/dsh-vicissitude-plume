/**
 * Host entry of @trisetide/vicissitude-plume.
 *
 * Mounts one generic multi-repository LLM Wiki service: repository
 * configuration, Git credentials, session selection/inheritance, five global
 * model tools, Markdown+Git storage with a derived SQLite cache, and the
 * read-only browser/settings Remote surface. No ElyH plugin is required.
 * @module @trisetide/vicissitude-plume
 */
import z from '@deepseek-ai/schemastery';
import { VicissitudePlumeService } from "./service.js";
/** Cordis plugin name. */
export const name = 'vicissitude-plume';
/** Prerequisite host services. All other services are optional and resolved lazily. */
export const inject = ['tools', 'systemPrompt'];
/** Validation and defaults for {@link Config}. */
export const Config = z.object({
    stateDir: z.string().required(),
});
/**
 * Mount the service and register its global tools and session gate.
 * @param ctx - Host context carrying tools and optional credentials/sessions.
 * @param config - plugin state directory.
 */
export async function apply(ctx, config) {
    if (typeof config.stateDir !== 'string' || config.stateDir.trim() === '') {
        throw new Error('vicissitude-plume: stateDir must be an absolute directory');
    }
    const service = new VicissitudePlumeService(ctx, { stateDir: config.stateDir });
    await service.init();
}
export { VicissitudePlumeService } from "./service.js";
export { WIKI_TOOL_NAMES, WIKI_TOOL_NAME_ZH } from "./types.js";
export { DEFAULT_WIKI_MEMORY_PROMPT, MAX_WIKI_MEMORY_PROMPT_LENGTH } from "./prompt.js";
export { WikiError } from "./errors.js";
//# sourceMappingURL=index.js.map