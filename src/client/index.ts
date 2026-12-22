/**
 * Browser half of @trisetide/vicissitude-plume: settings sections, the shared
 * session repository picker, and the read-only Wiki browser.
 * @module @trisetide/vicissitude-plume/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { createVicissitudePlumeApi } from './api.ts'
import { RepoPicker, type RepoPickerInjected } from './RepoPicker.tsx'
import { SettingsPage, type SettingsPageInjected } from './SettingsPage.tsx'
import { WikiBrowserPage, type WikiBrowserInjected } from './WikiBrowserPage.tsx'
import { en, NS, zh, type VicissitudePlumeLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Vicissitude-Plume Web UI copy. */
    vicissitudePlume: VicissitudePlumeLocaleKey
  }
}

/** Services the Web shell provides. */
export const inject = ['slots', 'locale', 'connection']

/**
 * Register the plugin's two settings sections and two session picker seats.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const { rpc } = ctx.get('connection') as ConnectionHandle
  const api = createVicissitudePlumeApi(rpc)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'vicissitude-plume: dictionaries')
  ctx.slots.inject('settings.section', function* () {
    yield ctx.slots.register({
      name: 'settings.section',
      id: 'vicissitude-plume',
      order: 70,
      label: () => ctx.locale.bind(NS)('navMemory'),
      locale: NS,
      inject: (): SettingsPageInjected => ({ api }),
    }, SettingsPage)
    yield ctx.slots.register({
      name: 'settings.section',
      id: 'vicissitude-plume-browser',
      order: 71,
      label: () => ctx.locale.bind(NS)('navBrowser'),
      locale: NS,
      inject: (): WikiBrowserInjected => ({ api }),
    }, WikiBrowserPage)
  })
  // DSH renders conversation.input.left inside the composer on both the new-session
  // page and existing conversations. Registering conversation.hero.options as well
  // would show two pickers on the same blank-session page, so only input.left is mounted.
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left',
    id: 'vicissitude-plume.repo-picker',
    order: 15,
    locale: NS,
    inject: (): RepoPickerInjected => ({ api }),
  }, RepoPicker))
}