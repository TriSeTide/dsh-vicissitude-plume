// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { CredentialView, HostSnapshot, VicissitudePlumeApi } from '../src/client/api.ts'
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
