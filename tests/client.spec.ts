// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  createVicissitudePlumeApi, normalizePicker, normalizeSnapshot, VicissitudePlumeRemoteError, ENDPOINTS,
} from '../src/client/api.ts'
import { en, zh } from '../src/client/locales.ts'
import { DEFAULT_WIKI_MEMORY_PROMPT } from '../src/prompt.ts'
import { RepoPicker } from '../src/client/RepoPicker.tsx'
import { SettingsPage } from '../src/client/SettingsPage.tsx'
import { WikiBrowserPage } from '../src/client/WikiBrowserPage.tsx'
import { apply as applyClient, BROWSER_PANEL_ID } from '../src/client/index.ts'

type Rpc = Parameters<typeof createVicissitudePlumeApi>[0]

function fakeRpc(value: unknown = { repos: [], credentials: [], stateDir: '/tmp/state' }) {
  const calls: { endpoint: string; payload: unknown }[] = []
  const rpc: Rpc = {
    call: async (_channel, endpoint, payload) => {
      calls.push({ endpoint, payload })
      return { ok: true as const, value }
    },
  }
  return { rpc, calls }
}

function tOf(dict: Record<string, string>): (key: string) => string {
  return key => dict[key] ?? key
}

describe('vicissitudePlume client RPC adapter', () => {
  it('maps every operation to its endpoint and forwards the abort signal', async () => {
    const { rpc, calls } = fakeRpc()
    const api = createVicissitudePlumeApi(rpc)
    const signal = new AbortController().signal
    await api.state(signal)
    await api.addRepo({ name: 'N', location: '/tmp/x' }, signal)
    await api.updateRepo('repo_1', { name: 'N2', autoPush: false }, signal)
    await api.deleteRepo('repo_1', signal)
    await api.retrySync('repo_1', signal)
    await api.testConnection('https://example.test/x.git', 'cred_1', signal)
    await api.testRepo('repo_1', signal)
    await api.addCredential({ name: 'C', type: 'https', username: 'u' }, signal)
    await api.updateCredential('cred_1', { name: 'C2', type: 'ssh' }, signal)
    await api.setCredentialSecret('cred_1', 's3cret', signal)
    await api.clearCredentialSecret('cred_1', signal)
    await api.deleteCredential('cred_1', signal)
    await api.loginCredential('cred_1', signal)
    await api.getSessionRepo('s1', signal)
    await api.setSessionRepo('s1', 'repo_1', signal)
    await api.browse({ repoId: 'repo_1', includeArchived: true }, signal)
    await api.search({ repoId: 'repo_1', query: 'x' }, signal)
    await api.read({ repoId: 'repo_1', ref: 'pg_1' }, signal)
    await api.history({ repoId: 'repo_1', pageId: 'pg_1' }, signal)
    await api.lint({ repoId: 'repo_1' }, signal)
    expect(calls.map(call => call.endpoint)).toEqual([
      ENDPOINTS.state, ENDPOINTS.addRepo, ENDPOINTS.updateRepo, ENDPOINTS.deleteRepo, ENDPOINTS.retrySync,
      ENDPOINTS.testConnection, ENDPOINTS.testRepo, ENDPOINTS.addCredential, ENDPOINTS.updateCredential,
      ENDPOINTS.setCredentialSecret, ENDPOINTS.clearCredentialSecret, ENDPOINTS.deleteCredential,
      ENDPOINTS.loginCredential, ENDPOINTS.getSessionRepo, ENDPOINTS.setSessionRepo, ENDPOINTS.browse,
      ENDPOINTS.browserSearch, ENDPOINTS.browserRead, ENDPOINTS.browserHistory, ENDPOINTS.browserLint,
    ])
    expect(calls[1]?.payload).toEqual({ args: { input: { name: 'N', location: '/tmp/x' } } })
    expect(calls[3]?.payload).toEqual({ args: { repoId: 'repo_1' } })
    expect(calls[12]?.payload).toEqual({ args: { credentialId: 'cred_1' } })
    expect(calls[13]?.payload).toEqual({ args: { sessionId: 's1' } })
    expect(calls[14]?.payload).toEqual({ args: { input: { sessionId: 's1', repoId: 'repo_1' } } })
    expect(calls[19]?.payload).toEqual({ args: { input: { repoId: 'repo_1' } } })
  })

  it('normalizes loginCredential results and snapshots', async () => {
    const calls: { endpoint: string; payload: unknown }[] = []
    const rpc: Rpc = {
      call: async (_channel, endpoint, payload) => {
        calls.push({ endpoint, payload })
        return {
          ok: true as const,
          value: { ok: false, message: 'helper failed', code: 'WIKI_AUTH_FAILED', snapshot: { repos: [], credentials: [], stateDir: '/tmp/state' } },
        }
      },
    }
    const result = await createVicissitudePlumeApi(rpc).loginCredential('cred_1', new AbortController().signal)
    expect(calls).toEqual([{ endpoint: ENDPOINTS.loginCredential, payload: { args: { credentialId: 'cred_1' } } }])
    expect(result).toEqual({
      ok: false, message: 'helper failed', code: 'WIKI_AUTH_FAILED',
      snapshot: { repos: [], credentials: [], stateDir: '/tmp/state' },
    })
  })

  it('surfaces Host error codes as VicissitudePlumeRemoteError', async () => {
    const rpc: Rpc = {
      call: async () => ({ ok: false as const, error: { code: 'vicissitudePlume/WIKI_REPO_UNAVAILABLE', message: 'gone', details: {} } }),
    }
    const api = createVicissitudePlumeApi(rpc)
    await expect(api.state(new AbortController().signal)).rejects.toBeInstanceOf(VicissitudePlumeRemoteError)
    await expect(api.state(new AbortController().signal)).rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_REPO_UNAVAILABLE' })
  })

  it('maps pullRepo to its own endpoint with an optional branch and normalizes the returned snapshot', async () => {
    const { rpc, calls } = fakeRpc({ repos: [{ repoId: 'repo_1', name: 'Pulled' }], credentials: [], stateDir: '/tmp/state' })
    const api = createVicissitudePlumeApi(rpc)
    const signal = new AbortController().signal
    const snapshot = await api.pullRepo('repo_1', signal)
    await api.pullRepo('repo_1', signal, 'feature')
    expect(calls).toEqual([
      { endpoint: ENDPOINTS.pullRepo, payload: { args: { repoId: 'repo_1' } } },
      { endpoint: ENDPOINTS.pullRepo, payload: { args: { repoId: 'repo_1', branch: 'feature' } } },
    ])
    expect(ENDPOINTS.pullRepo).toBe('vicissitudePlume/pullRepo')
    expect(snapshot.repos[0]).toMatchObject({ repoId: 'repo_1', name: 'Pulled' })
    expect(snapshot.repos[0]?.availableBranches).toEqual([])
  })

  it('maps graph to browserGraph with branch/includeArchived and returns the graph payload unchanged', async () => {
    const graph = {
      repoId: 'repo_1', branch: 'feature', head: 'h', availableBranches: ['main', 'feature'], includeArchived: true,
      nodes: [], links: [], sourceLinks: [], kinds: [], stats: { pageCount: 0, linkCount: 0, orphanCount: 0, sourceCount: 0 },
    }
    const { rpc, calls } = fakeRpc(graph)
    const api = createVicissitudePlumeApi(rpc)
    const result = await api.graph({ repoId: 'repo_1', branch: 'feature', includeArchived: true }, new AbortController().signal)
    expect(calls).toEqual([{ endpoint: ENDPOINTS.browserGraph, payload: { args: { input: { repoId: 'repo_1', branch: 'feature', includeArchived: true } } } }])
    expect(ENDPOINTS.browserGraph).toBe('vicissitudePlume/browserGraph')
    expect(result).toEqual(graph)
  })

  it('forwards branch on browse/search/read/history/lint and targeted retrySync, and keeps error details', async () => {
    const { rpc, calls } = fakeRpc({ repoId: 'repo_1', branch: 'feature', head: 'head', availableBranches: ['feature', 'main'], pages: [] })
    const api = createVicissitudePlumeApi(rpc)
    const signal = new AbortController().signal
    await api.browse({ repoId: 'repo_1', branch: 'feature', includeArchived: true }, signal)
    await api.search({ repoId: 'repo_1', branch: 'feature', query: 'x' }, signal)
    await api.read({ repoId: 'repo_1', branch: 'feature', ref: 'pg_1' }, signal)
    await api.history({ repoId: 'repo_1', branch: 'feature', pageId: 'pg_1' }, signal)
    await api.lint({ repoId: 'repo_1', branch: 'feature' }, signal)
    await api.retrySync('repo_1', signal, 'feature')
    expect(calls.map(call => call.payload)).toEqual([
      { args: { input: { repoId: 'repo_1', branch: 'feature', includeArchived: true } } },
      { args: { input: { repoId: 'repo_1', branch: 'feature', query: 'x' } } },
      { args: { input: { repoId: 'repo_1', branch: 'feature', ref: 'pg_1' } } },
      { args: { input: { repoId: 'repo_1', branch: 'feature', pageId: 'pg_1' } } },
      { args: { input: { repoId: 'repo_1', branch: 'feature' } } },
      { args: { repoId: 'repo_1', branch: 'feature' } },
    ])

    const detailed = createVicissitudePlumeApi({
      call: async () => ({
        ok: false as const,
        error: {
          code: 'vicissitudePlume/WIKI_BRANCH_NOT_FOUND', message: 'missing; available branches: main',
          details: { availableBranches: ['main'] },
        },
      }),
    })
    const error = await detailed.browse({ repoId: 'repo_1', branch: 'missing' }, signal).catch(cause => cause) as { code: string; details: Record<string, unknown> }
    expect(error.code).toBe('vicissitudePlume/WIKI_BRANCH_NOT_FOUND')
    expect(error.details).toEqual({ availableBranches: ['main'] })
  })

  it('normalizes malformed snapshots safely and retains per-repo prompt text only', () => {
    const snapshot = normalizeSnapshot({
      repos: [
        { repoId: 'r' },
        { repoId: 'custom', prompt: { enabled: false, text: 'Stored prompt' } },
        { repoId: 'empty', prompt: { enabled: false, text: '' } },
        { repoId: 'broken', prompt: { enabled: true, text: 42 } },
        { repoId: 'string', prompt: 'Legacy string prompt' },
      ],
      extra: true,
    })
    expect(snapshot.repos).toHaveLength(5)
    expect(snapshot.repos[0]?.availableBranches).toEqual([])
    expect(snapshot.repos[0]?.branchSync).toEqual({})
    expect(snapshot.repos[0]?.prompt).toEqual({ text: DEFAULT_WIKI_MEMORY_PROMPT })
    expect(snapshot.repos[1]?.prompt).toEqual({ text: 'Stored prompt' })
    expect('enabled' in snapshot.repos[1]!.prompt).toBe(false)
    expect(snapshot.repos[2]?.prompt).toEqual({ text: '' })
    expect(snapshot.repos[3]?.prompt).toEqual({ text: DEFAULT_WIKI_MEMORY_PROMPT })
    expect(snapshot.repos[4]?.prompt).toEqual({ text: 'Legacy string prompt' })
    expect(snapshot.credentials).toEqual([])
    const picker = normalizePicker({ sessionId: 's', repoId: null, repos: [{ repoId: 'p' }] })
    expect(picker.repoId).toBeNull()
    expect(picker.workspaceKey).toBe('')
    expect(picker.injectMemoryPrompt).toBe(true)
    expect(picker.injectOverview).toBe(true)
    expect(picker.repos[0]?.prompt).toEqual({ text: DEFAULT_WIKI_MEMORY_PROMPT })
    const disabled = normalizePicker({ sessionId: 's2', repoId: 'p', workspaceKey: 'ws', injectMemoryPrompt: false, injectOverview: true, repos: [] })
    expect(disabled).toMatchObject({ repoId: 'p', injectMemoryPrompt: false, injectOverview: true })
  })

  it('maps setRepoPrompt to its RPC endpoint and argument envelope', async () => {
    const { rpc, calls } = fakeRpc()
    const api = createVicissitudePlumeApi(rpc)
    const signal = new AbortController().signal
    await api.setRepoPrompt('repo_1', { text: 'Edited prompt' }, signal)
    expect(calls).toEqual([
      { endpoint: ENDPOINTS.setRepoPrompt, payload: { args: { input: { repoId: 'repo_1', prompt: { text: 'Edited prompt' } } } } },
    ])
    await expect(api.setRepoPrompt('repo_1', { text: '' }, signal)).resolves.toMatchObject({ repos: [] })
  })

  it('maps independent setSessionInjection switches to the RPC endpoint', async () => {
    const { rpc, calls } = fakeRpc({ sessionId: 's1', repoId: 'repo_1', workspaceKey: 'ws', injectMemoryPrompt: false, injectOverview: true, repos: [] })
    const api = createVicissitudePlumeApi(rpc)
    const signal = new AbortController().signal
    const first = await api.setSessionInjection('s1', { injectMemoryPrompt: false }, signal)
    const second = await api.setSessionInjection('s1', { injectOverview: false }, signal)
    expect(calls.map(call => call.endpoint)).toEqual([ENDPOINTS.setSessionInjection, ENDPOINTS.setSessionInjection])
    expect(calls.map(call => call.payload)).toEqual([
      { args: { input: { sessionId: 's1', injectMemoryPrompt: false } } },
      { args: { input: { sessionId: 's1', injectOverview: false } } },
    ])
    expect(first).toMatchObject({ injectMemoryPrompt: false, injectOverview: true })
    expect(second).toMatchObject({ injectMemoryPrompt: false, injectOverview: true })
  })
})

describe('client locale completeness and component smoke rendering', () => {
  it('has identical non-empty Chinese and English key sets', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
    for (const key of Object.keys(zh) as (keyof typeof zh)[]) {
      expect(zh[key].trim().length).toBeGreaterThan(0)
      expect(en[key].trim().length).toBeGreaterThan(0)
    }
    expect(zh.navMemory).toBe('Wiki 记忆')
    expect(en.navMemory).toBe('Wiki memory')
    expect(zh.credentialUsername).toBe('用户名')
    expect(en.credentialUsername).toBe('Username')
    expect(zh.credentialUsername).not.toContain('可选')
    expect(zh.credentialUsernameHint).toContain('HTTPS 必填')
    expect(zh.defaultBranch).toBe('默认分支')
    expect(en.defaultBranch).toBe('Default branch')
    expect(zh.browserBranch).toBe('查看分支')
    expect(en.browserBranch).toBe('View branch')
    expect(zh.branchHint).toContain('createBranch')
    expect(en.branchHint).toContain('createBranch')
    expect(zh.availableBranches).toBe('可用分支')
    expect(en.availableBranches).toBe('Available branches')
    expect(zh.branchSyncTitle).toBe('分支同步')
    expect(en.branchSyncTitle).toBe('Branch sync')
    expect(zh.statusSynced).toBe('已同步')
    expect(en.statusSynced).toBe('Synced')
    expect(zh.memoryPrompt).toBe('记忆提示词')
    expect(en.memoryPrompt).toBe('Memory prompt')
    expect(zh.pullRepo).toBe('拉代码并重建索引')
    expect(en.pullRepo).toBe('Pull code and rebuild index')
    expect(zh.pullingRepo).toContain('正在')
    expect(en.pullingRepo).toContain('Pulling')
    expect(zh.pullDone).toContain('重建索引')
    expect(en.pullDone).toContain('rebuilt the index')
    expect(zh.memoryPromptRestoreDefault).toBe('恢复默认')
    expect(en.memoryPromptRestoreDefault).toBe('Restore default')
    expect(zh.memoryPromptText).toBe('提示词内容')
    expect(en.memoryPromptText).toBe('Prompt text')
    expect(zh.memoryPromptSaved).toContain('已保存')
    expect(en.memoryPromptSaved).toBe('Memory prompt saved')
    expect(zh.injectMemoryPrompt).toBe('自动注入记忆提示词')
    expect(zh.injectOverview).toBe('自动注入短索引总览')
    expect(en.injectMemoryPrompt).toBe('Auto-inject memory prompt')
    expect(en.injectOverview).toBe('Auto-inject short index overview')
    expect('memoryPromptEnabled' in zh).toBe(false)
    expect('memoryPromptEnabled' in en).toBe(false)
    expect('memoryPromptRequired' in zh).toBe(false)
    expect('memoryPromptTooLong' in zh).toBe(false)
    expect('memoryPromptEnabledHint' in en).toBe(false)
  })

  it('renders the picker, settings page and browser page without throwing on server render', () => {
    const { rpc } = fakeRpc()
    const api = createVicissitudePlumeApi(rpc)
    const picker = renderToStaticMarkup(createElement(RepoPicker, { api, t: tOf(zh), sessionId: 's1' } as never))
    expect(picker).toContain('Wiki 仓库')
    expect(picker).toContain('不使用 Wiki')
    const settings = renderToStaticMarkup(createElement(SettingsPage, { api, t: tOf(zh) } as never))
    expect(settings).toContain('加载中')
    const browser = renderToStaticMarkup(createElement(WikiBrowserPage, { api, t: tOf(en) } as never))
    expect(browser).toContain('Read-only Wiki browser')
    expect(browser).toContain('Loading…')
  })

  it('registers two complementary picker seats, one settings section, and a matching main/sidebar browser pair', () => {
    const entries: { name: string; options: Record<string, unknown>; component: unknown }[] = []
    const ctx = {
      get: (key: string): unknown => key === 'connection'
        ? { rpc: { call: async () => ({ ok: true, value: {} }) } }
        : undefined,
      effect: (task: () => unknown): (() => void) => { task(); return () => undefined },
      locale: { register: () => () => undefined, bind: () => (key: string) => (zh as Record<string, string>)[key] ?? key },
      slots: {
        inject: (_name: string, task: () => unknown): (() => void) => { task(); return () => undefined },
        register: (options: Record<string, unknown>, component: unknown): (() => void) => {
          entries.push({ name: String(options['name']), options, component })
          return () => undefined
        },
      },
    }
    applyClient(ctx as never)
    const byName = (name: string) => entries.filter(entry => entry.name === name)
    expect(entries.map(entry => entry.name).sort()).toEqual([
      'conversation.hero.options', 'conversation.session.header.utilities', 'main', 'settings.section', 'sidebar.panellist',
    ].sort())
    expect(byName('conversation.input.left')).toHaveLength(0)
    expect(byName('settings.section').map(entry => entry.options['id'])).toEqual(['vicissitude-plume'])
    const settingsLabel = byName('settings.section')[0]!.options['label'] as () => string
    expect(settingsLabel()).toBe(zh.navMemory)
    const main = byName('main')[0]!
    const sidebar = byName('sidebar.panellist')[0]!
    expect(main.options['key']).toBe(BROWSER_PANEL_ID)
    expect(sidebar.options['id']).toBe(BROWSER_PANEL_ID)
    expect(sidebar.options['order']).toBe(32)
    expect((sidebar.options['label'] as () => string)()).toBe(zh.navBrowser)
    expect(byName('conversation.session.header.utilities')[0]!.options['order']).toBe(85)
    expect(byName('conversation.hero.options')[0]!.options['order']).toBe(35)
  })
})
