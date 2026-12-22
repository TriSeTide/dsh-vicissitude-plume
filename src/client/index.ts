/**
 * Browser half of @trisetide/vicissitude-plume: the Wiki memory settings
 * section, the top session repository picker (blank hero and existing
 * conversation header), and the Wiki browser main panel with its sidebar entry.
 * @module @trisetide/vicissitude-plume/client
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import { createVicissitudePlumeApi } from './api.ts'
import { HeaderRepoPicker, RepoPicker, type RepoPickerInjected } from './RepoPicker.tsx'
import { SettingsPage, type SettingsPageInjected } from './SettingsPage.tsx'
import { WikiBrowserPage, type WikiBrowserInjected } from './WikiBrowserPage.tsx'
import { WikiIcon } from './WikiIcon.tsx'
import { en, NS, zh, type VicissitudePlumeLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Vicissitude-Plume Web UI copy. */
    vicissitudePlume: VicissitudePlumeLocaleKey
  }
}

/** Services the Web shell provides. */
export const inject = ['slots', 'locale', 'connection']

/** Sidebar list id and matching main panel key. */
export const BROWSER_PANEL_ID = 'vicissitude-plume-browser' as MainPanelId

/**
 * Register the Wiki memory settings section, the Wiki browser main panel and
 * sidebar entry, and the two complementary Session repository picker seats:
 * conversation.hero.options on a blank new-session hero and
 * conversation.session.header.utilities on an existing Session. DSH hides the
 * session header utilities when hideChrome is true (blank) and only renders
 * hero.options on a blank hero, so each session shows exactly one picker.
 * @param ctx - client root context.
 */
export function apply(ctx: Context): void {
  const { rpc } = ctx.get('connection') as ConnectionHandle
  const api = createVicissitudePlumeApi(rpc)
  const t = ctx.locale.bind(NS)
  const browserPanelId = BROWSER_PANEL_ID

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'vicissitude-plume: dictionaries')

  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'vicissitude-plume',
    order: 70,
    label: () => t('navMemory'),
    locale: NS,
    inject: (): SettingsPageInjected => ({ api }),
  }, SettingsPage))

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: browserPanelId,
    locale: NS,
    inject: (): WikiBrowserInjected => ({ api }),
  }, WikiBrowserPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: browserPanelId,
    order: 32,
    locale: NS,
    label: () => t('navBrowser'),
  }, WikiIcon))

  ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities',
    id: 'vicissitude-plume-repo-picker-header',
    order: 85,
    locale: NS,
    inject: (): RepoPickerInjected => ({ api }),
  }, HeaderRepoPicker))
  ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
    name: 'conversation.hero.options',
    id: 'vicissitude-plume-repo-picker-hero',
    order: 35,
    locale: NS,
    inject: (): RepoPickerInjected => ({ api }),
  }, RepoPicker))
}
