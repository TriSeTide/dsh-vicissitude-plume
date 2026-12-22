// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { CredentialView, HostSnapshot, RepoView, VicissitudePlumeApi } from '../src/client/api.ts'
import { VicissitudePlumeRemoteError } from '../src/client/api.ts'
import { en, zh } from '../src/client/locales.ts'
import { SettingsPage } from '../src/client/SettingsPage.tsx'

function tOf(dict: Record<string, string>): (key: string) => string {
  return key => dict[key] ?? key
}

const emptySnapshot: HostSnapshot = {
  repos: [], credentials: [], identity: { name: 'Tester', email: 'tester@example.com' }, stateDir: '/tmp/state',
}

const httpsCredential: CredentialView = {
  credentialId: 'cred_1', name: 'HTTPS wiki', type: 'https', username: 'alice',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', secretSet: true,
}

function stubApi(overrides: Partial<VicissitudePlumeApi>): VicissitudePlumeApi {
  return { state: async () => emptySnapshot, ...overrides } as unknown as VicissitudePlumeApi
}

let roots: Root[] = []
let containers: HTMLElement[] = []

beforeAll(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  await act(async () => { for (const root of roots) root.unmount() })
  roots = []
  for (const container of containers) container.remove()
  containers = []
  document.body.innerHTML = ''
})

async function waitFor(check: () => boolean, timeoutMs = 1500): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out')
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
  }
}

async function mount(node: ReactNode): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  containers.push(container)
  await act(async () => { root.render(node) })
  return container
}

async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await Promise.resolve()
  })
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function buttonsNamed(container: HTMLElement, label: string): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll('button')).filter(button => button.textContent?.trim() === label)
}

function fieldInput(container: HTMLElement, label: string): HTMLInputElement {
  const labels = Array.from(container.querySelectorAll('label'))
  const match = labels.find(labelElement => labelElement.querySelector('span')?.textContent === label)
  const input = match?.querySelector('input')
  if (!(input instanceof HTMLInputElement)) throw new Error(`input not found: ${label}`)
  return input
}

async function renderSettings(api: VicissitudePlumeApi): Promise<HTMLElement> {
  const container = await mount(createElement(SettingsPage, { api, t: tOf(zh) } as never))
  await waitFor(() => container.querySelector('h2')?.textContent === zh.title)
  return container
}

describe('credential token guide', () => {
  it('shows the hint, opens the accessible modal from its link, traps focus, closes on Escape and reopens', async () => {
    const container = await renderSettings(stubApi({ state: async () => ({ ...emptySnapshot, credentials: [httpsCredential] }) }))

    expect(container.textContent).toContain(zh.credentialGuideHintLead)
    expect(container.textContent).toContain(zh.credentialGuideHintTail)
    expect(container.textContent).toContain('设置访问令牌')
    expect(container.textContent).toContain('清除访问令牌')
    expect(container.textContent).not.toContain('保存秘密')
    expect(container.textContent).not.toContain('清除秘密')
    expect(Object.values(zh).some(value => value.includes('秘密'))).toBe(false)
    expect(Object.values(en).some(value => /secret/i.test(value))).toBe(false)

    const link = Array.from(container.querySelectorAll('a')).find(anchor => anchor.textContent === zh.credentialGuideLink)
    expect(link).toBeDefined()
    expect(link?.getAttribute('href')).toBe('#vicissitude-plume-credential-guide')
    expect(link?.getAttribute('aria-haspopup')).toBe('dialog')
    link!.focus()
    await click(link!)

    let dialog = container.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    const labelledBy = dialog?.getAttribute('aria-labelledby')
    expect(labelledBy).toBeTruthy()
    expect(document.getElementById(labelledBy!)?.textContent).toBe(zh.credentialGuideTitle)
    expect(document.activeElement).toBe(dialog)
    const dialogText = dialog?.textContent ?? ''
    for (const step of [
      zh.credentialGuideStepLogin, zh.credentialGuideStepOpenSettings, zh.credentialGuideStepCreateToken,
      zh.credentialGuideStepCopyToken, zh.credentialGuideStepUseToken,
    ]) expect(dialogText).toContain(step)
    expect(dialogText).toContain('只显示一次')
    expect(dialogText).toContain('设置访问令牌')
    expect(dialogText).not.toContain('GitHub')

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    })
    expect(document.activeElement?.textContent).toBe(zh.close)
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    })
    expect(dialog?.contains(document.activeElement)).toBe(true)

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(link)

    await click(link!)
    dialog = container.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    const close = buttonsNamed(dialog!, zh.close)[0]
    expect(close).toBeDefined()
    await click(close!)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
  })

  it('keeps the credential form and typed input after a failure, then auto-opens the guide after add succeeds', async () => {
    let fail = true
    let added: CredentialView | undefined
    const snapshot = (): HostSnapshot => ({ ...emptySnapshot, credentials: added === undefined ? [] : [added] })
    const api = stubApi({
      state: async () => snapshot(),
      addCredential: async (input) => {
        if (fail) {
          throw new VicissitudePlumeRemoteError('vicissitudePlume/WIKI_CREDENTIAL_STORE_UNAVAILABLE', 'credential store is unavailable')
        }
        added = {
          credentialId: 'cred_new', name: input.name, type: input.type, username: input.username ?? null,
          createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', secretSet: false,
        }
        return snapshot()
      },
    })
    const container = await renderSettings(api)
    await click(buttonsNamed(container, zh.addCredential)[0]!)
    const nameInput = fieldInput(container, zh.credentialName)
    await typeInto(nameInput, 'Internal HTTPS')
    const usernameInput = fieldInput(container, zh.credentialUsername)
    await typeInto(usernameInput, 'alice')
    await click(buttonsNamed(container, zh.save)[0]!)
    await waitFor(() => container.textContent?.includes('credential store is unavailable') ?? false)

    expect(container.textContent).toContain(zh.actionFailed)
    expect(container.textContent).toContain('credential store is unavailable (vicissitudePlume/WIKI_CREDENTIAL_STORE_UNAVAILABLE)')
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(fieldInput(container, zh.credentialName).value).toBe('Internal HTTPS')
    expect(fieldInput(container, zh.credentialUsername).value).toBe('alice')

    fail = false
    await click(buttonsNamed(container, zh.save)[0]!)
    await waitFor(() => container.querySelector('[role="dialog"]') !== null)
    expect(container.textContent).toContain(zh.credentialAdded)
    expect(container.textContent).toContain('Internal HTTPS')
    expect(container.querySelector('[role="dialog"]')?.getAttribute('aria-modal')).toBe('true')
  })
})

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (cause: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject })
  return { promise, resolve, reject }
}

const existingRepo: RepoView = {
  repoId: 'repo_1', name: 'Existing Wiki', kind: 'local', location: '/wiki', localPath: '/wiki',
  branch: 'main', credentialRef: null, autoPush: true, formatVersion: 1,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', recovery: null,
  sync: { state: 'idle', lastError: null, lastErrorCode: null, lastAttemptAt: null, commitsAhead: 0 },
  locationDisplay: '/wiki', initialized: true, currentBranch: 'main',
  head: '0123456789012345678901234567890123456789', dirty: false, ready: true,
  status: 'ready', lastError: null, commitsAhead: 0,
}

describe('repository save loading feedback', () => {
  it('shows busy text, spinner and status while addRepo is pending, then closes the form after resolving', async () => {
    const pending = deferred<HostSnapshot>()
    let calls = 0
    const api = stubApi({
      state: async () => emptySnapshot,
      addRepo: () => { calls += 1; return pending.promise },
    })
    const container = await renderSettings(api)
    await click(buttonsNamed(container, zh.addRepo)[0]!)
    expect(container.querySelector('h4')?.textContent).toBe(zh.addRepoTitle)
    await typeInto(fieldInput(container, zh.name), 'Slow wiki')
    await typeInto(fieldInput(container, zh.location), 'D:\\wikis\\slow')

    const save = buttonsNamed(container, zh.save)[0]!
    await click(save)
    expect(calls).toBe(1)
    const busyButton = container.querySelector<HTMLButtonElement>('button[aria-busy="true"]')
    expect(busyButton).not.toBeNull()
    expect(busyButton).toBe(save)
    expect(busyButton?.disabled).toBe(true)
    expect(busyButton?.textContent).toContain(zh.savingNewRepo)
    expect(busyButton?.querySelector('.vicissitude-plume-spinner')).not.toBeNull()
    const status = container.querySelector('[role="status"]')
    expect(status?.getAttribute('aria-live')).toBe('polite')
    expect(status?.textContent).toContain(zh.repoSavingHint)
    expect(container.querySelector('h4')?.textContent).toBe(zh.addRepoTitle)
    expect(fieldInput(container, zh.name).value).toBe('Slow wiki')

    await act(async () => { pending.resolve(emptySnapshot); await pending.promise })
    await waitFor(() => !container.textContent?.includes(zh.addRepoTitle))
    expect(container.querySelector('button[aria-busy="true"]')).toBeNull()
    expect(container.querySelector('.vicissitude-plume-spinner')).toBeNull()
    expect(container.querySelector('[role="status"]')?.textContent ?? '').toBe('')
    expect(container.textContent).toContain(zh.addRepoDone)
  })

  it('restores the add save button and keeps typed input after addRepo rejects', async () => {
    const pending = deferred<HostSnapshot>()
    const api = stubApi({ state: async () => emptySnapshot, addRepo: () => pending.promise })
    const container = await renderSettings(api)
    await click(buttonsNamed(container, zh.addRepo)[0]!)
    await typeInto(fieldInput(container, zh.name), 'Keep me')
    await typeInto(fieldInput(container, zh.location), 'D:\\wikis\\keep')
    await click(buttonsNamed(container, zh.save)[0]!)
    expect(container.querySelector('button[aria-busy="true"]')).not.toBeNull()

    await act(async () => {
      pending.reject(new VicissitudePlumeRemoteError('vicissitudePlume/WIKI_REPO_NOT_COMPATIBLE', 'remote repository is not an LLM Wiki'))
      await pending.promise.catch(() => undefined)
    })
    await waitFor(() => container.textContent?.includes('remote repository is not an LLM Wiki') ?? false)
    expect(container.textContent).toContain(zh.actionFailed)
    expect(container.textContent).toContain('vicissitudePlume/WIKI_REPO_NOT_COMPATIBLE')
    const save = buttonsNamed(container, zh.save)[0]!
    expect(save.disabled).toBe(false)
    expect(save.getAttribute('aria-busy')).toBeNull()
    expect(save.textContent).toBe(zh.save)
    expect(container.querySelector('.vicissitude-plume-spinner')).toBeNull()
    expect(container.querySelector('[role="status"]')?.textContent ?? '').toBe('')
    expect(container.querySelector('h4')?.textContent).toBe(zh.addRepoTitle)
    expect(fieldInput(container, zh.name).value).toBe('Keep me')
    expect(fieldInput(container, zh.location).value).toBe('D:\\wikis\\keep')
  })

  it('shows the editing-specific busy state for updateRepo and closes the form after resolving', async () => {
    const pending = deferred<HostSnapshot>()
    let updatedId = ''
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [existingRepo] }),
      updateRepo: (repoId) => { updatedId = repoId; return pending.promise },
    })
    const container = await renderSettings(api)
    await click(buttonsNamed(container, zh.editRepo)[0]!)
    expect(container.querySelector('h4')?.textContent).toBe(zh.editRepoTitle)
    await typeInto(fieldInput(container, zh.name), 'Renamed Wiki')
    await click(buttonsNamed(container, zh.save)[0]!)
    expect(updatedId).toBe('repo_1')
    const busyButton = container.querySelector<HTMLButtonElement>('button[aria-busy="true"]')
    expect(busyButton).not.toBeNull()
    expect(busyButton?.disabled).toBe(true)
    expect(busyButton?.textContent).toContain(zh.savingRepo)
    expect(busyButton?.textContent).not.toContain(zh.savingNewRepo)
    expect(busyButton?.querySelector('.vicissitude-plume-spinner')).not.toBeNull()
    expect(container.querySelector('[role="status"]')?.textContent).toContain(zh.repoSavingEditHint)

    await act(async () => { pending.resolve({ ...emptySnapshot, repos: [existingRepo] }); await pending.promise })
    await waitFor(() => !container.textContent?.includes(zh.editRepoTitle))
    expect(container.textContent).toContain(zh.repoUpdated)
    expect(container.querySelector('button[aria-busy="true"]')).toBeNull()
  })
})
