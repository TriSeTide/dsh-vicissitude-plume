import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  createVicissitudePlumeApi, normalizePicker, normalizeSnapshot, VicissitudePlumeRemoteError, ENDPOINTS,
} from '../src/client/api.ts'
import { en, zh } from '../src/client/locales.ts'
import { RepoPicker } from '../src/client/RepoPicker.tsx'
import { SettingsPage } from '../src/client/SettingsPage.tsx'
import { WikiBrowserPage } from '../src/client/WikiBrowserPage.tsx'

type Rpc = Parameters<typeof createVicissitudePlumeApi>[0]

function fakeRpc(value: unknown = { repos: [], credentials: [], identity: { name: 'A', email: 'a@b.c' }, stateDir: '/tmp/state' }) {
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
    await api.setIdentity({ name: 'A', email: 'a@b.c' }, signal)
    await api.getSessionRepo('s1', signal)
    await api.setSessionRepo('s1', 'repo_1', signal)
    await api.browse('repo_1', true, signal)
    await api.search({ repoId: 'repo_1', query: 'x' }, signal)
    await api.read({ repoId: 'repo_1', ref: 'pg_1' }, signal)
    await api.history({ repoId: 'repo_1', pageId: 'pg_1' }, signal)
    await api.lint('repo_1', signal)
    expect(calls.map(call => call.endpoint)).toEqual([
      ENDPOINTS.state, ENDPOINTS.addRepo, ENDPOINTS.updateRepo, ENDPOINTS.deleteRepo, ENDPOINTS.retrySync,
      ENDPOINTS.testConnection, ENDPOINTS.testRepo, ENDPOINTS.addCredential, ENDPOINTS.updateCredential,
      ENDPOINTS.setCredentialSecret, ENDPOINTS.clearCredentialSecret, ENDPOINTS.deleteCredential,
      ENDPOINTS.setIdentity, ENDPOINTS.getSessionRepo, ENDPOINTS.setSessionRepo, ENDPOINTS.browse,
      ENDPOINTS.browserSearch, ENDPOINTS.browserRead, ENDPOINTS.browserHistory, ENDPOINTS.browserLint,
    ])
    expect(calls[1]?.payload).toEqual({ args: { input: { name: 'N', location: '/tmp/x' } } })
    expect(calls[3]?.payload).toEqual({ args: { repoId: 'repo_1' } })
    expect(calls[13]?.payload).toEqual({ args: { sessionId: 's1' } })
    expect(calls[14]?.payload).toEqual({ args: { input: { sessionId: 's1', repoId: 'repo_1' } } })
    expect(calls[19]?.payload).toEqual({ args: { input: { repoId: 'repo_1' } } })
  })

  it('surfaces Host error codes as VicissitudePlumeRemoteError', async () => {
    const rpc: Rpc = {
      call: async () => ({ ok: false as const, error: { code: 'vicissitudePlume/WIKI_REPO_UNAVAILABLE', message: 'gone', details: {} } }),
    }
    const api = createVicissitudePlumeApi(rpc)
    await expect(api.state(new AbortController().signal)).rejects.toBeInstanceOf(VicissitudePlumeRemoteError)
    await expect(api.state(new AbortController().signal)).rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_REPO_UNAVAILABLE' })
  })

  it('normalizes malformed snapshots safely', () => {
    const snapshot = normalizeSnapshot({ repos: [{ repoId: 'r' }], extra: true })
    expect(snapshot.repos).toHaveLength(1)
    expect(snapshot.credentials).toEqual([])
    expect(snapshot.identity).toEqual({ name: '', email: '' })
    const picker = normalizePicker({ sessionId: 's', repoId: null, repos: [] })
    expect(picker.repoId).toBeNull()
    expect(picker.workspaceKey).toBe('')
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
    expect(browser).toContain('Choose a Wiki repository.')
  })
})