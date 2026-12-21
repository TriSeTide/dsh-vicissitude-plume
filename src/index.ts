import type { Context } from '@deepseek-ai/cordis'

export const name = 'vicissitude-plume'

/**
 * Reserve the host entry for the generic multi-repository LLM Wiki plugin.
 * The feature implementation has not started; see docs/architecture/llm-wiki/DEVELOPMENT.zh.md in ElyH.
 */
export function apply(_ctx: Context): void {
  // Intentionally empty: no tools, UI, Git access, or state writes yet.
}
