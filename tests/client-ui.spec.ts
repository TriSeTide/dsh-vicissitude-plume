// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { BrowseResult, CredentialLoginResult, CredentialView, HostSnapshot, LintResult, PageRead, PageSummary, RepoView, SearchItem, SearchResponse, VicissitudePlumeApi } from '../src/client/api.ts'
import { VicissitudePlumeRemoteError } from '../src/client/api.ts'
import { en, zh } from '../src/client/locales.ts'
import { SettingsPage } from '../src/client/SettingsPage.tsx'
import { WikiGraphView } from '../src/client/WikiGraph.tsx'
import { DEFAULT_WIKI_MEMORY_PROMPT } from '../src/prompt.ts'
import { RepoPicker } from '../src/client/RepoPicker.tsx'
import { WikiBrowserPage } from '../src/client/WikiBrowserPage.tsx'
import type { WikiGraph } from '../src/client/api.ts'

function tOf(dict: Record<string, string>): (key: string) => string {
  return key => dict[key] ?? key
}

const emptySnapshot: HostSnapshot = {
  repos: [], credentials: [], stateDir: '/tmp/state',
}

const httpsCredential: CredentialView = {
  credentialId: 'cred_1', name: 'HTTPS wiki', type: 'https', username: 'alice', host: null,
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

async function typeIntoTextarea(textarea: HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    setter?.call(textarea, value)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function selectValue(select: HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
    setter?.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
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

function fieldTextarea(container: HTMLElement, label: string): HTMLTextAreaElement {
  const labels = Array.from(container.querySelectorAll('label'))
  const match = labels.find(labelElement => labelElement.querySelector('span')?.textContent === label)
  const textarea = match?.querySelector('textarea')
  if (!(textarea instanceof HTMLTextAreaElement)) throw new Error(`textarea not found: ${label}`)
  return textarea
}

function dialogOf(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('[role="dialog"]')
}

function dialogHeading(container: HTMLElement): string | undefined {
  const dialog = dialogOf(container)
  const id = dialog?.getAttribute('aria-labelledby')
  return id ? document.getElementById(id)?.textContent ?? undefined : undefined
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
          credentialId: 'cred_new', name: input.name, type: input.type, username: input.username ?? null, host: input.host ?? null,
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
    expect(dialogHeading(container)).toBe(zh.addCredential)
    expect(dialogOf(container)?.textContent).toContain('credential store is unavailable')
    expect(fieldInput(container, zh.credentialName).value).toBe('Internal HTTPS')
    expect(fieldInput(container, zh.credentialUsername).value).toBe('alice')

    fail = false
    await click(buttonsNamed(container, zh.save)[0]!)
    await waitFor(() => dialogHeading(container) === zh.credentialGuideTitle)
    expect(container.textContent).toContain(zh.credentialAdded)
    expect(container.textContent).toContain('Internal HTTPS')
    expect(dialogOf(container)?.getAttribute('aria-modal')).toBe('true')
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
  branchSync: {}, availableBranches: ['main'],
  prompt: { text: 'Existing memory prompt' },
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
    expect(dialogHeading(container)).toBe(zh.addRepoTitle)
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
    expect(dialogHeading(container)).toBe(zh.addRepoTitle)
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
    expect(dialogHeading(container)).toBe(zh.addRepoTitle)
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
    expect(dialogHeading(container)).toBe(zh.editRepoTitle)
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

describe('per-repository memory prompt settings dialog', () => {
  const promptRepo: RepoView = { ...existingRepo, prompt: { text: 'Existing memory prompt' } }

  it('opens from the card after Delete with text-only accessible fields, traps focus, restores defaults, and cancels without saving', async () => {
    let calls = 0
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [promptRepo] }),
      setRepoPrompt: async () => { calls += 1; return { ...emptySnapshot, repos: [promptRepo] } },
    })
    const container = await renderSettings(api)
    const buttons = Array.from(container.querySelectorAll('button'))
    const deleteIndex = buttons.findIndex(button => button.textContent?.trim() === zh.delete)
    const promptIndex = buttons.findIndex(button => button.textContent?.trim() === zh.memoryPrompt)
    expect(deleteIndex).toBeGreaterThanOrEqual(0)
    expect(promptIndex).toBe(deleteIndex + 1)
    const promptButton = buttons[promptIndex] as HTMLButtonElement
    expect(promptButton.parentElement?.contains(buttons[deleteIndex]!)).toBe(true)
    promptButton.focus()
    await click(promptButton)

    const dialog = dialogOf(container)!
    expect(dialog).not.toBeNull()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-labelledby')).toBe('vicissitude-plume-prompt-title')
    expect(dialogHeading(container)).toBe(zh.memoryPrompt)
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull()
    expect(dialog.textContent).not.toContain('启用记忆提示词')
    expect(dialog.textContent).not.toContain('关闭后')
    const textarea = fieldTextarea(dialog, zh.memoryPromptText)
    expect(textarea.value).toBe('Existing memory prompt')
    expect(textarea.getAttribute('aria-required')).toBeNull()
    expect(textarea.getAttribute('aria-invalid')).toBeNull()
    expect(document.activeElement).toBe(textarea)
    const describedBy = textarea.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    expect(document.getElementById(describedBy!)?.textContent).toBe(zh.memoryPromptHint)
    expect(dialog.textContent).toContain(zh.memoryPromptScope.replace('{name}', promptRepo.name))
    expect(dialog.textContent).toContain(zh.memoryPromptHint)

    // The shared ModalDialog keeps Tab/Shift+Tab inside the prompt dialog.
    const dialogButtons = Array.from(dialog.querySelectorAll('button'))
    const firstButton = dialogButtons[0]!
    const lastButton = dialogButtons[dialogButtons.length - 1]!
    firstButton.focus()
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })) })
    expect(document.activeElement).toBe(lastButton)
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })) })
    expect(document.activeElement).toBe(firstButton)

    // Restore default resets the text.
    await typeIntoTextarea(textarea, 'Changed prompt')
    const restore = buttonsNamed(dialog, zh.memoryPromptRestoreDefault)[0]!
    expect(restore.getAttribute('title')).toBe(zh.memoryPromptRestoreDefaultHint)
    await click(restore)
    expect(fieldTextarea(dialog, zh.memoryPromptText).value).toBe(DEFAULT_WIKI_MEMORY_PROMPT)
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull()

    // Cancel closes without calling the RPC and returns focus to the card button.
    await click(buttonsNamed(dialog, zh.cancel)[0]!)
    expect(dialogOf(container)).toBeNull()
    expect(calls).toBe(0)
    expect(document.activeElement).toBe(promptButton)

    // Escape also closes and restores focus.
    await click(promptButton)
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(dialogOf(container)).toBeNull()
    expect(document.activeElement).toBe(promptButton)

    // Empty text is allowed because injection is controlled by the Session switch, not by a per-repo enable flag.
    await click(promptButton)
    const reopened = dialogOf(container)!
    const reopenedTextarea = fieldTextarea(reopened, zh.memoryPromptText)
    await typeIntoTextarea(reopenedTextarea, '   ')
    expect(buttonsNamed(reopened, zh.save)[0]!.disabled).toBe(false)
    expect(reopened.querySelector('[role="alert"]')).toBeNull()
    expect(reopenedTextarea.getAttribute('aria-invalid')).toBeNull()
    await click(buttonsNamed(reopened, zh.cancel)[0]!)
  })

  it('saves prompt text with busy feedback, closes on success, and keeps input when the RPC fails', async () => {
    const pending = deferred<HostSnapshot>()
    const calls: { repoId: string; prompt: { text: string } }[] = []
    let fail = true
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [promptRepo] }),
      setRepoPrompt: async (repoId, prompt) => {
        calls.push({ repoId, prompt })
        if (fail) throw new VicissitudePlumeRemoteError('vicissitudePlume/WIKI_INVALID_INPUT', 'prompt was rejected by host')
        return await pending.promise
      },
    })
    const container = await renderSettings(api)
    const promptButton = buttonsNamed(container, zh.memoryPrompt)[0]!
    promptButton.focus()
    await click(promptButton)
    let dialog = dialogOf(container)!
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull()
    const textarea = fieldTextarea(dialog, zh.memoryPromptText)
    await typeIntoTextarea(textarea, 'Edited prompt text')
    await click(buttonsNamed(dialog, zh.save)[0]!)
    await waitFor(() => (dialog.textContent ?? '').includes('prompt was rejected by host'))
    expect(calls[0]).toEqual({ repoId: 'repo_1', prompt: { text: 'Edited prompt text' } })
    expect(dialogHeading(container)).toBe(zh.memoryPrompt)
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain(zh.actionFailed)
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('vicissitudePlume/WIKI_INVALID_INPUT')
    expect(fieldTextarea(dialog, zh.memoryPromptText).value).toBe('Edited prompt text')
    const failedSave = buttonsNamed(dialog, zh.save)[0]!
    expect(failedSave.disabled).toBe(false)
    expect(failedSave.getAttribute('aria-busy')).toBeNull()
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1)
    expect(dialog.contains(dialog.querySelector('[role="alert"]'))).toBe(true)

    fail = false
    await typeIntoTextarea(fieldTextarea(dialog, zh.memoryPromptText), 'Saved prompt text')
    await click(buttonsNamed(dialog, zh.save)[0]!)
    expect(calls[1]).toEqual({ repoId: 'repo_1', prompt: { text: 'Saved prompt text' } })
    dialog = dialogOf(container)!
    expect(dialog.getAttribute('aria-busy')).toBe('true')
    const busySave = dialog.querySelector<HTMLButtonElement>('button[aria-busy="true"]')!
    expect(busySave).not.toBeNull()
    expect(busySave.disabled).toBe(true)
    expect(busySave.getAttribute('aria-busy')).toBe('true')
    expect(busySave.textContent).toContain(zh.memoryPromptSaving)
    expect(busySave.querySelector('.vicissitude-plume-spinner')).not.toBeNull()
    expect(buttonsNamed(dialog, zh.close)[0]!.disabled).toBe(true)
    expect(fieldTextarea(dialog, zh.memoryPromptText).disabled).toBe(true)
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(dialogOf(container)).not.toBeNull()

    await act(async () => {
      pending.resolve({ ...emptySnapshot, repos: [{ ...promptRepo, prompt: { text: 'Saved prompt text' } }] })
      await pending.promise
    })
    await waitFor(() => dialogOf(container) === null)
    expect(container.textContent).toContain(zh.memoryPromptSaved)
    expect(document.activeElement).toBe(promptButton)
  })

  it('leaves the existing repository edit dialog payload free of prompt fields', async () => {
    let payload: Record<string, unknown> | undefined
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [promptRepo] }),
      updateRepo: async (_repoId, patch) => { payload = { ...patch }; return { ...emptySnapshot, repos: [promptRepo] } },
    })
    const container = await renderSettings(api)
    await click(buttonsNamed(container, zh.editRepo)[0]!)
    expect(dialogHeading(container)).toBe(zh.editRepoTitle)
    expect(dialogOf(container)?.querySelector('textarea')).toBeNull()
    await typeInto(fieldInput(container, zh.name), 'Renamed without prompt reset')
    await click(buttonsNamed(dialogOf(container)!, zh.save)[0]!)
    await waitFor(() => payload !== undefined)
    expect(payload?.['name']).toBe('Renamed without prompt reset')
    expect(payload !== undefined && 'prompt' in payload).toBe(false)
    await waitFor(() => dialogOf(container) === null)
  })
})
const secondRepo: RepoView = {
  ...existingRepo, repoId: 'repo_2', name: 'Second Wiki', location: '/wiki2', localPath: '/wiki2', locationDisplay: '/wiki2',
}
const pageOne: PageSummary = {
  pageId: 'pg_one', path: 'wiki/one.md', title: 'Page One', kind: 'topic', status: 'active',
  revision: 'a'.repeat(40), aliases: [], sources: [],
}
const pageTwo: PageSummary = {
  pageId: 'pg_two', path: 'wiki/two.md', title: 'Page Two', kind: 'topic', status: 'active',
  revision: 'b'.repeat(40), aliases: [], sources: [],
}
const searchItem: SearchItem = {
  pageId: 'pg_memory', title: 'Memory Result', path: 'wiki/memory.md', revision: 'm'.repeat(40), kind: 'topic',
  status: 'active', aliases: [], snippet: 'Match snippet', matches: ['body'], score: 1,
}

function pageSummary(pageId: string, title: string): PageSummary {
  return { pageId, title, path: 'wiki/' + pageId + '.md', kind: 'topic', status: 'active', revision: 'c'.repeat(40), aliases: [], sources: [] }
}

function pageReadOf(page: PageSummary, body: string, branch = 'main'): PageRead {
  return {
    kind: 'page', branch, pageId: page.pageId, title: page.title, path: page.path, pageKind: page.kind,
    status: page.status, aliases: page.aliases, revision: page.revision, currentRevision: page.revision,
    isCurrent: true, body, offset: 0, totalChars: body.length, truncated: false, nextOffset: null,
    links: [], backlinks: [], invalidLinks: [], sources: [],
  }
}

describe('top session repository picker menu', () => {
  it('shows the noRepo default in a menu button, switches repositories, and exposes retry after a failure', async () => {
    let selectedRepoId: string | null = null
    let injectMemoryPrompt = true
    let injectOverview = true
    let failNext = false
    const repos = [existingRepo, { ...secondRepo, status: 'needs-auth' as const }]
    const snapshot = (repoId: string | null) => ({
      sessionId: 's1', repoId, workspaceKey: 'ws', injectMemoryPrompt, injectOverview, repos,
    })
    const api = stubApi({
      getSessionRepo: async () => snapshot(selectedRepoId),
      setSessionRepo: async (sessionId, repoId) => {
        if (failNext) {
          failNext = false
          throw new VicissitudePlumeRemoteError('vicissitudePlume/WIKI_REPO_UNAVAILABLE', 'repository unavailable')
        }
        expect(sessionId).toBe('s1')
        selectedRepoId = repoId
        return snapshot(repoId)
      },
    })
    const container = await mount(createElement(RepoPicker, { api, t: tOf(zh), sessionId: 's1' } as never))
    await waitFor(() => container.querySelector('button[aria-haspopup="menu"]')?.textContent?.includes(zh.noRepo) === true)
    const chip = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
    expect(container.querySelector('select')).toBeNull()
    expect(chip().getAttribute('aria-expanded')).toBe('false')
    expect(chip().getAttribute('aria-label')).toContain(zh.noRepo)
    expect(chip().querySelector('svg')).not.toBeNull()

    await click(chip())
    expect(chip().getAttribute('aria-expanded')).toBe('true')
    let items = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    expect(items).toHaveLength(3)
    expect(items[0]?.textContent).toBe(zh.noRepo)
    expect(items[0]?.getAttribute('aria-current')).toBe('true')
    const secondText = items.find(item => item.textContent?.includes('Second Wiki'))?.textContent ?? ''
    expect(secondText).toContain(zh.statusNeedsAuth)
    expect(document.querySelectorAll('[role="menuitemcheckbox"]')).toHaveLength(0)

    await click(items[1]!)
    await waitFor(() => selectedRepoId === existingRepo.repoId)
    await waitFor(() => chip().textContent?.includes(existingRepo.name) === true)
    expect(chip().getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[role="menu"]')).toBeNull()

    await click(chip())
    items = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    await click(items.find(item => item.textContent === zh.noRepo)!)
    await waitFor(() => selectedRepoId === null)
    await waitFor(() => chip().textContent?.includes(zh.noRepo) === true)

    failNext = true
    await click(chip())
    items = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    await click(items.find(item => item.textContent?.includes(existingRepo.name))!)
    await waitFor(() => container.querySelector('button[aria-label^="重试"]') !== null)
    expect(container.querySelector('button[aria-label^="重试"]')?.getAttribute('title')).toContain('repository unavailable')
    expect(container.querySelector('button[aria-label^="重试"]')?.textContent).toBe(zh.pickerRetry)
  })

  it('shows two independent session switches only when a repository is selected, persists them across switches, and handles save failures', async () => {
    let selectedRepoId: string | null = null
    let injectMemoryPrompt = true
    let injectOverview = true
    let failNext = false
    const calls: { injectMemoryPrompt?: boolean; injectOverview?: boolean }[] = []
    const repos = [existingRepo, secondRepo]
    const snapshot = (repoId: string | null) => ({
      sessionId: 's1', repoId, workspaceKey: 'ws', injectMemoryPrompt, injectOverview, repos,
    })
    const api = stubApi({
      getSessionRepo: async () => snapshot(selectedRepoId),
      setSessionRepo: async (_sessionId, repoId) => { selectedRepoId = repoId; return snapshot(repoId) },
      setSessionInjection: async (_sessionId, patch) => {
        calls.push(patch)
        if (failNext) {
          failNext = false
          throw new VicissitudePlumeRemoteError('vicissitudePlume/WIKI_INVALID_INPUT', 'switch rejected')
        }
        if (patch.injectMemoryPrompt !== undefined) injectMemoryPrompt = patch.injectMemoryPrompt
        if (patch.injectOverview !== undefined) injectOverview = patch.injectOverview
        return snapshot(selectedRepoId)
      },
    })
    const container = await mount(createElement(RepoPicker, { api, t: tOf(zh), sessionId: 's1' } as never))
    await waitFor(() => container.querySelector('button[aria-haspopup="menu"]')?.textContent?.includes(zh.noRepo) === true)
    const chip = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!
    const toggles = (): HTMLButtonElement[] => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]'))
    const menuItems = (): HTMLButtonElement[] => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))

    // With Do not use a Wiki selected, the two switches are hidden.
    await click(chip())
    expect(menuItems()).toHaveLength(3)
    expect(toggles()).toHaveLength(0)
    await click(menuItems().find(item => item.textContent?.includes(existingRepo.name))!)
    await waitFor(() => selectedRepoId === existingRepo.repoId)
    await waitFor(() => chip().textContent?.includes(existingRepo.name) === true)

    // A selected repository shows both switches at the bottom, defaulting to true.
    await click(chip())
    expect(toggles()).toHaveLength(2)
    expect(toggles()[0]?.textContent).toBe(zh.injectMemoryPrompt)
    expect(toggles()[1]?.textContent).toBe(zh.injectOverview)
    expect(toggles()[0]?.getAttribute('aria-checked')).toBe('true')
    expect(toggles()[1]?.getAttribute('aria-checked')).toBe('true')
    expect(menuItems()).toHaveLength(3)

    // Each switch saves independently while the menu stays open.
    await click(toggles()[0]!)
    await waitFor(() => calls.length === 1)
    expect(calls[0]).toEqual({ injectMemoryPrompt: false })
    await waitFor(() => toggles()[0]?.getAttribute('aria-checked') === 'false')
    expect(toggles()[1]?.getAttribute('aria-checked')).toBe('true')
    expect(document.querySelector('[role="menu"]')).not.toBeNull()
    await click(toggles()[1]!)
    await waitFor(() => calls.length === 2)
    expect(calls[1]).toEqual({ injectOverview: false })
    await waitFor(() => toggles()[1]?.getAttribute('aria-checked') === 'false')
    expect(toggles()[0]?.getAttribute('aria-checked')).toBe('false')

    // Selecting another repository keeps the session switch values.
    await click(menuItems().find(item => item.textContent?.includes(secondRepo.name))!)
    await waitFor(() => selectedRepoId === secondRepo.repoId)
    await waitFor(() => chip().textContent?.includes(secondRepo.name) === true)
    await click(chip())
    expect(toggles()[0]?.getAttribute('aria-checked')).toBe('false')
    expect(toggles()[1]?.getAttribute('aria-checked')).toBe('false')

    // Switching back to no Wiki hides both switches; selecting a repository again shows the stored values.
    await click(menuItems().find(item => item.textContent === zh.noRepo)!)
    await waitFor(() => selectedRepoId === null)
    await waitFor(() => chip().textContent?.includes(zh.noRepo) === true)
    await click(chip())
    expect(toggles()).toHaveLength(0)
    await click(menuItems().find(item => item.textContent?.includes(existingRepo.name))!)
    await waitFor(() => selectedRepoId === existingRepo.repoId)
    await click(chip())
    expect(toggles()[0]?.getAttribute('aria-checked')).toBe('false')
    expect(toggles()[1]?.getAttribute('aria-checked')).toBe('false')

    // A rejected switch save leaves the displayed state unchanged, shows an error with retry, and retry clears it.
    failNext = true
    await click(toggles()[0]!)
    await waitFor(() => container.querySelector('button[aria-label^="重试"]') !== null)
    expect(calls.length).toBe(3)
    expect(calls[2]).toEqual({ injectMemoryPrompt: true })
    expect(container.querySelector('button[aria-label^="重试"]')?.getAttribute('title')).toContain('switch rejected')
    expect(toggles()[0]?.getAttribute('aria-checked')).toBe('false')
    expect(toggles()[1]?.getAttribute('aria-checked')).toBe('false')
    await click(container.querySelector('button[aria-label^="重试"]')!)
    await waitFor(() => container.querySelector('button[aria-label^="重试"]') === null)
  })
})

describe('Wiki browser main panel', () => {
  it('auto-loads the page list, renders the two-column main layout, and opens a page as Markdown', async () => {
    let browseCalls = 0
    const readCalls: string[] = []
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [existingRepo] }),
      browse: async (input) => {
        browseCalls += 1
        expect(input.repoId).toBe(existingRepo.repoId)
        expect(input.includeArchived).toBe(false)
        expect(input.branch).toBe('main')
        return { repoId: input.repoId, branch: input.branch ?? 'main', head: existingRepo.head ?? '', availableBranches: ['main'], pages: [pageOne, pageTwo] }
      },
      read: async (input) => {
        readCalls.push(input.ref)
        return pageReadOf(input.ref === pageOne.pageId ? pageOne : pageTwo, 'Readable **Markdown** body')
      },
    })
    const container = await mount(createElement(WikiBrowserPage, { api, t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    expect(browseCalls).toBe(1)
    expect(container.querySelector('.vicissitude-plume-browser-layout')).not.toBeNull()
    expect(container.querySelector('select[aria-label="Wiki 仓库"]')).not.toBeNull()
    expect(container.querySelector('aside[aria-label="页面"]')).not.toBeNull()
    expect(container.textContent).toContain(zh.cacheUnchecked)
    expect(container.textContent).toContain(zh.noPageSelected)

    const pageButton = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes(pageOne.title))!
    await click(pageButton)
    await waitFor(() => container.textContent?.includes('Readable **Markdown** body') ?? false)
    expect(readCalls).toEqual([pageOne.pageId])
    expect(container.querySelector('[aria-current="page"]')?.textContent).toContain(pageOne.title)
    expect(container.querySelector('[data-test-markdown]')).not.toBeNull()
    expect(container.querySelectorAll('pre')).toHaveLength(0)
    expect(container.textContent).toContain(zh.pageMeta)
  })

  it('ignores stale page-list and page-read responses after a repository or page switch', async () => {
    const oldBrowse = deferred<BrowseResult>()
    const newBrowse = deferred<BrowseResult>()
    const oldPageRead = deferred<PageRead>()
    const newPageRead = deferred<PageRead>()
    const oldPage = pageSummary('pg_old', 'Old Page')
    const newPageA = pageSummary('pg_new_a', 'New Page A')
    const newPageB = pageSummary('pg_new_b', 'New Page B')
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [existingRepo, secondRepo] }),
      browse: (input) => input.repoId === existingRepo.repoId ? oldBrowse.promise : newBrowse.promise,
      read: (input) => input.ref === newPageA.pageId ? oldPageRead.promise : newPageRead.promise,
    })
    const container = await mount(createElement(WikiBrowserPage, { api, t: tOf(zh) } as never))
    await waitFor(() => container.querySelector('select[aria-label="Wiki 仓库"]') !== null)
    await waitFor(() => container.textContent?.includes(zh.loadingPages) ?? false)
    await selectValue(container.querySelector('select')!, secondRepo.repoId)
    await waitFor(() => container.querySelector<HTMLSelectElement>('select')?.value === secondRepo.repoId)

    await act(async () => { oldBrowse.resolve({ repoId: existingRepo.repoId, branch: 'main', head: 'old', availableBranches: ['main'], pages: [oldPage] }); await oldBrowse.promise })
    expect(container.textContent).not.toContain(oldPage.title)
    await act(async () => { newBrowse.resolve({ repoId: secondRepo.repoId, branch: 'main', head: 'new', availableBranches: ['main'], pages: [newPageA, newPageB] }); await newBrowse.promise })
    await waitFor(() => container.textContent?.includes(newPageA.title) ?? false)
    expect(container.textContent).not.toContain(oldPage.title)

    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes(newPageA.title))!)
    await waitFor(() => container.textContent?.includes(zh.loadingPage) ?? false)
    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes(newPageB.title))!)
    await act(async () => { oldPageRead.resolve(pageReadOf(newPageA, 'OLD PAGE BODY')); await oldPageRead.promise })
    expect(container.textContent).not.toContain('OLD PAGE BODY')
    await act(async () => { newPageRead.resolve(pageReadOf(newPageB, 'NEW PAGE BODY')); await newPageRead.promise })
    await waitFor(() => container.textContent?.includes('NEW PAGE BODY') ?? false)
    expect(container.textContent).not.toContain('OLD PAGE BODY')
  })

  it('searches on submit, refreshes search results on includeArchived change, and clears back to pages', async () => {
    const browseCalls: boolean[] = []
    const searchCalls: { query: string; includeArchived: boolean | undefined }[] = []
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [existingRepo] }),
      browse: async (input) => {
        browseCalls.push(input.includeArchived === true)
        return { repoId: input.repoId, branch: input.branch ?? 'main', head: existingRepo.head ?? '', availableBranches: ['main'], pages: [pageOne] }
      },
      search: async (input): Promise<SearchResponse> => {
        searchCalls.push({ query: input.query, includeArchived: input.includeArchived })
        return { repoId: input.repoId, branch: input.branch ?? 'main', head: existingRepo.head ?? '', query: input.query, items: [searchItem], total: 1, index: { status: 'fresh' } }
      },
    })
    const container = await mount(createElement(WikiBrowserPage, { api, t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!
    await typeInto(searchInput, 'memory')
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await waitFor(() => searchCalls.length === 1)
    expect(searchCalls[0]).toEqual({ query: 'memory', includeArchived: false })
    await waitFor(() => container.textContent?.includes(searchItem.title) ?? false)

    const archived = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    await click(archived)
    await waitFor(() => searchCalls.length === 2)
    expect(searchCalls[1]).toEqual({ query: 'memory', includeArchived: true })

    await typeInto(searchInput, '')
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await waitFor(() => browseCalls.length === 2)
    expect(browseCalls).toEqual([false, true])
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
  })
})

describe('Wiki browser branch selector', () => {
  const branchRepo: RepoView = { ...existingRepo, availableBranches: ['feature', 'main', 'other'] }

  function branchPage(id: string, title: string): PageSummary {
    return { ...pageSummary(id, title), path: 'wiki/' + id + '.md' }
  }

  function lintResultOf(branch: string): LintResult {
    return {
      repoId: branchRepo.repoId, branch, head: branchRepo.head ?? '', availableBranches: branchRepo.availableBranches as string[],
      ok: true, issues: [], advisory: [], counts: {}, index: null, pageCount: 1, sourceCount: 0,
    }
  }

  it('defaults to the repository default branch, lists all branches, and sends branch on browse/search/read/history/lint', async () => {
    const browseInputs: { repoId: string; branch?: string | undefined; includeArchived?: boolean | undefined }[] = []
    const readInputs: { repoId: string; branch?: string | undefined; ref: string }[] = []
    const historyInputs: { repoId: string; branch?: string | undefined; pageId: string }[] = []
    const lintInputs: { repoId: string; branch?: string | undefined }[] = []
    const searchInputs: { repoId: string; branch?: string | undefined; query: string }[] = []
    const featurePage = branchPage('pg_feature', 'Feature Page')
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [branchRepo] }),
      browse: async (input) => {
        browseInputs.push({ repoId: input.repoId, branch: input.branch, includeArchived: input.includeArchived })
        return {
          repoId: input.repoId, branch: input.branch ?? 'main', head: branchRepo.head ?? '', availableBranches: ['feature', 'main', 'other'],
          pages: input.branch === 'feature' ? [featurePage] : [pageOne, pageTwo],
        }
      },
      search: async (input): Promise<SearchResponse> => {
        searchInputs.push({ repoId: input.repoId, branch: input.branch, query: input.query })
        return { repoId: input.repoId, branch: input.branch ?? 'main', head: branchRepo.head ?? '', query: input.query, items: [searchItem], total: 1, index: { status: 'fresh' } }
      },
      read: async (input) => {
        readInputs.push({ repoId: input.repoId, branch: input.branch, ref: input.ref })
        return input.ref === featurePage.pageId
          ? pageReadOf(featurePage, 'FEATURE PAGE BODY', input.branch ?? 'main')
          : pageReadOf(pageOne, 'MAIN PAGE BODY', input.branch ?? 'main')
      },
      history: async (input) => {
        historyInputs.push({ repoId: input.repoId, branch: input.branch, pageId: input.pageId })
        return { repoId: input.repoId, branch: input.branch ?? 'main', pageId: input.pageId, path: 'wiki/p.md', versions: [], total: 0, offset: 0, limit: 20, hasMore: false }
      },
      lint: async (input) => {
        lintInputs.push({ repoId: input.repoId, branch: input.branch })
        return lintResultOf(input.branch ?? 'main')
      },
    })
    const container = await mount(createElement(WikiBrowserPage, { api, t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)

    const repoSelect = container.querySelector<HTMLSelectElement>('select[aria-label="Wiki 仓库"]')!
    const branchSelect = container.querySelector<HTMLSelectElement>('select[aria-label="查看分支"]')!
    expect(repoSelect.value).toBe(branchRepo.repoId)
    expect(branchSelect).not.toBeNull()
    expect(branchSelect.value).toBe('main')
    const optionValues = Array.from(branchSelect.options).map(option => option.value)
    expect(optionValues).toEqual(['main', 'feature', 'other'])
    expect(Array.from(branchSelect.options).find(option => option.value === 'main')?.textContent).toContain(zh.defaultBranch)
    expect(browseInputs[0]).toEqual({ repoId: branchRepo.repoId, branch: 'main', includeArchived: false })

    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes(pageOne.title))!)
    await waitFor(() => container.textContent?.includes('MAIN PAGE BODY') ?? false)
    expect(readInputs[0]?.branch).toBe('main')
    await click(buttonsNamed(container, zh.viewHistory)[0]!)
    await waitFor(() => historyInputs.length === 1)
    expect(historyInputs[0]?.branch).toBe('main')
    await click(buttonsNamed(container, zh.runLint)[0]!)
    await waitFor(() => lintInputs.length === 1)
    expect(lintInputs[0]).toEqual({ repoId: branchRepo.repoId, branch: 'main' })

    await selectValue(branchSelect, 'feature')
    await waitFor(() => container.textContent?.includes(featurePage.title) ?? false)
    expect(branchSelect.value).toBe('feature')
    expect(container.textContent).not.toContain('MAIN PAGE BODY')
    expect(browseInputs.some(input => input.branch === 'feature')).toBe(true)

    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes(featurePage.title))!)
    await waitFor(() => container.textContent?.includes('FEATURE PAGE BODY') ?? false)
    expect(readInputs.at(-1)?.branch).toBe('feature')
    await click(buttonsNamed(container, zh.viewHistory)[0]!)
    await waitFor(() => historyInputs.length === 2)
    expect(historyInputs.at(-1)?.branch).toBe('feature')
    await click(buttonsNamed(container, zh.runLint)[0]!)
    await waitFor(() => lintInputs.length === 2)
    expect(lintInputs.at(-1)).toEqual({ repoId: branchRepo.repoId, branch: 'feature' })

    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!
    await typeInto(searchInput, 'memory')
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await waitFor(() => searchInputs.length === 1)
    expect(searchInputs[0]).toEqual({ repoId: branchRepo.repoId, branch: 'feature', query: 'memory' })
    await waitFor(() => container.textContent?.includes(searchItem.title) ?? false)
  })

  it('clears old results/pages on branch switch and ignores stale branch responses', async () => {
    const featureBrowse = deferred<BrowseResult>()
    const otherBrowse = deferred<BrowseResult>()
    const mainRead = deferred<PageRead>()
    const featurePage = branchPage('pg_feature', 'Feature Page')
    const otherPage = branchPage('pg_other', 'Other Page')
    const browseBranches: (string | undefined)[] = []
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [branchRepo] }),
      browse: (input) => {
        browseBranches.push(input.branch)
        if (input.branch === 'main') {
          return Promise.resolve({ repoId: input.repoId, branch: 'main', head: branchRepo.head ?? '', availableBranches: ['feature', 'main', 'other'], pages: [pageOne] })
        }
        return input.branch === 'feature' ? featureBrowse.promise : otherBrowse.promise
      },
      search: async (input): Promise<SearchResponse> => ({
        repoId: input.repoId, branch: input.branch ?? 'main', head: branchRepo.head ?? '', query: input.query,
        items: [searchItem], total: 1, index: { status: 'fresh' },
      }),
      read: () => mainRead.promise,
      lint: async (input) => lintResultOf(input.branch ?? 'main'),
    })
    const container = await mount(createElement(WikiBrowserPage, { api, t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    const branchSelect = container.querySelector<HTMLSelectElement>('select[aria-label="查看分支"]')!

    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes(pageOne.title))!)
    await waitFor(() => container.textContent?.includes(zh.loadingPage) ?? false)
    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!
    await typeInto(searchInput, 'memory')
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await waitFor(() => container.textContent?.includes(searchItem.title) ?? false)

    await selectValue(branchSelect, 'feature')
    expect(container.textContent).not.toContain(searchItem.title)
    expect(container.textContent).not.toContain(pageOne.title)
    await waitFor(() => browseBranches.includes('feature'))
    await selectValue(branchSelect, 'other')
    await waitFor(() => browseBranches.includes('other'))

    await act(async () => { mainRead.resolve(pageReadOf(pageOne, 'STALE BRANCH BODY', 'main')); await mainRead.promise })
    expect(container.textContent).not.toContain('STALE BRANCH BODY')
    await act(async () => {
      featureBrowse.resolve({ repoId: branchRepo.repoId, branch: 'feature', head: branchRepo.head ?? '', availableBranches: ['feature', 'main', 'other'], pages: [featurePage] })
      await featureBrowse.promise
    })
    expect(container.textContent).not.toContain(featurePage.title)
    await act(async () => {
      otherBrowse.resolve({ repoId: branchRepo.repoId, branch: 'other', head: branchRepo.head ?? '', availableBranches: ['feature', 'main', 'other'], pages: [otherPage] })
      await otherBrowse.promise
    })
    await waitFor(() => container.textContent?.includes(otherPage.title) ?? false)
    expect(container.textContent).not.toContain(featurePage.title)
    expect(branchSelect.value).toBe('other')
  })

  it('follows a changed default branch until the user explicitly selects one', async () => {
    let repo: RepoView = { ...branchRepo, branch: 'main', availableBranches: ['feature', 'main'] }
    let stateCalls = 0
    const browseBranches: (string | undefined)[] = []
    const featurePage = branchPage('pg_feature', 'Feature Page')
    const api = stubApi({
      state: async () => {
        stateCalls += 1
        return { ...emptySnapshot, repos: [repo] }
      },
      browse: async (input) => {
        browseBranches.push(input.branch)
        return {
          repoId: input.repoId, branch: input.branch ?? 'main', head: repo.head ?? '', availableBranches: repo.availableBranches as string[],
          pages: input.branch === 'main' ? [pageOne] : [featurePage],
        }
      },
    })
    const container = await mount(createElement(WikiBrowserPage, { api, t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    const branchSelect = (): HTMLSelectElement => container.querySelector<HTMLSelectElement>('select[aria-label="查看分支"]')!
    expect(branchSelect().value).toBe('main')

    // No explicit user selection yet: a default-branch change must move the
    // active branch and reload pages for the new default.
    repo = { ...repo, branch: 'feature' }
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await new Promise(resolve => setTimeout(resolve, 10))
    })
    await waitFor(() => branchSelect().value === 'feature')
    await waitFor(() => container.textContent?.includes(featurePage.title) ?? false)
    expect(browseBranches.at(-1)).toBe('feature')
    expect(container.textContent).not.toContain(pageOne.title)

    // An explicit selection is kept while that branch remains available, even
    // if the configured default changes again.
    await selectValue(branchSelect(), 'main')
    await waitFor(() => branchSelect().value === 'main')
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    repo = { ...repo, branch: 'other', availableBranches: ['feature', 'main', 'other'] }
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await new Promise(resolve => setTimeout(resolve, 10))
    })
    await waitFor(() => Array.from(branchSelect().options).some(option => option.value === 'other'))
    expect(branchSelect().value).toBe('main')
    expect(container.textContent).toContain(pageOne.title)
    expect(stateCalls).toBeGreaterThanOrEqual(3)
  })

  it('never falls back to the old worktree HEAD after a branch switch; it shows only targetHead or a loading placeholder', async () => {
    const featureBrowse = deferred<BrowseResult>()
    const mainHead = '1'.repeat(40)
    const featureHead = 'f'.repeat(40)
    const repo: RepoView = { ...branchRepo, head: mainHead, availableBranches: ['feature', 'main'] }
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [repo] }),
      browse: (input) => input.branch === 'main'
        ? Promise.resolve({ repoId: input.repoId, branch: 'main', head: mainHead, availableBranches: ['feature', 'main'], pages: [pageOne] })
        : featureBrowse.promise,
    })
    const container = await mount(createElement(WikiBrowserPage, { api, t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    expect(container.textContent).toContain('HEAD: ' + mainHead.slice(0, 12))
    const branchSelect = container.querySelector<HTMLSelectElement>('select[aria-label="查看分支"]')!
    await selectValue(branchSelect, 'feature')
    await waitFor(() => container.textContent?.includes(zh.loading) ?? false)
    expect(container.textContent).not.toContain('HEAD: ' + mainHead.slice(0, 12))
    await act(async () => {
      featureBrowse.resolve({ repoId: repo.repoId, branch: 'feature', head: featureHead, availableBranches: ['feature', 'main'], pages: [pageOne] })
      await featureBrowse.promise
    })
    await waitFor(() => container.textContent?.includes('HEAD: ' + featureHead.slice(0, 12)) ?? false)
    expect(container.textContent).not.toContain('HEAD: ' + mainHead.slice(0, 12))
  })
})

describe('settings per-branch sync controls', () => {
  it('shows available branches and per-branch sync states/errors, and retries a specific branch while preserving default retry', async () => {
    const pendingSync = { state: 'pending' as const, lastError: 'push failed for feature', lastErrorCode: 'WIKI_GIT_FAILED', lastAttemptAt: '2026-01-01T00:00:00.000Z', commitsAhead: 2 }
    const divergedSync = { state: 'diverged' as const, lastError: 'remote side diverged', lastErrorCode: 'WIKI_REMOTE_DIVERGED', lastAttemptAt: '2026-01-01T00:00:00.000Z', commitsAhead: 1 }
    const syncedSync = { state: 'synced' as const, lastError: null, lastErrorCode: null, lastAttemptAt: '2026-01-01T00:00:00.000Z', commitsAhead: 0 }
    const defaultPending = { state: 'pending' as const, lastError: 'default push pending', lastErrorCode: 'WIKI_GIT_FAILED', lastAttemptAt: '2026-01-01T00:00:00.000Z', commitsAhead: 1 }
    const baseRepo: RepoView = {
      ...existingRepo,
      status: 'sync-pending',
      commitsAhead: 1,
      sync: defaultPending,
      availableBranches: ['archive', 'feature', 'main', 'side'],
      branchSync: { archive: syncedSync, feature: pendingSync, side: divergedSync },
    }
    const retries: { repoId: string; branch: string | undefined }[] = []
    const updatedRepo: RepoView = {
      ...baseRepo,
      branchSync: { archive: syncedSync, feature: syncedSync, side: divergedSync },
    }
    let snapshot: HostSnapshot = { ...emptySnapshot, repos: [baseRepo] }
    const api = stubApi({
      state: async () => snapshot,
      retrySync: async (repoId, _signal, branch) => {
        retries.push({ repoId, branch })
        if (branch === 'feature') snapshot = { ...emptySnapshot, repos: [updatedRepo] }
        return snapshot
      },
    })
    const container = await renderSettings(api)
    await waitFor(() => container.textContent?.includes(existingRepo.name) ?? false)

    expect(container.textContent).toContain(zh.availableBranches)
    expect(container.textContent).toContain('archive, feature, main, side')
    expect(container.textContent).toContain(zh.branchSyncTitle)
    expect(container.textContent).toContain('push failed for feature')
    expect(container.textContent).toContain('WIKI_GIT_FAILED')
    expect(container.textContent).toContain('remote side diverged')
    expect(container.textContent).toContain(zh.statusDiverged)
    const featureRow = container.querySelector('[data-branch="feature"]')!
    expect(featureRow.textContent).toContain(zh.statusSyncPending)
    expect(featureRow.textContent).toContain(zh.commitsAhead + ': 2')
    const archiveRow = container.querySelector('[data-branch="archive"]')!
    expect(archiveRow.textContent).toContain(zh.statusSynced)
    expect(archiveRow.querySelector('button')).toBeNull()

    const featureRetry = container.querySelector<HTMLButtonElement>('button[aria-label="' + zh.retrySync + ': feature"]')!
    expect(featureRetry).not.toBeNull()
    const sideRetry = container.querySelector<HTMLButtonElement>('button[aria-label="' + zh.retrySync + ': side"]')
    expect(sideRetry).not.toBeNull()
    await click(featureRetry)
    await waitFor(() => retries.length === 1)
    expect(retries[0]).toEqual({ repoId: existingRepo.repoId, branch: 'feature' })
    await waitFor(() => container.querySelector('[data-branch="feature"]')?.textContent?.includes(zh.statusSynced) ?? false)
    expect(container.querySelector('button[aria-label="' + zh.retrySync + ': feature"]')).toBeNull()
    expect(container.querySelector('button[aria-label="' + zh.retrySync + ': side"]')).not.toBeNull()

    const defaultRetry = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent?.trim() === zh.retrySync && !button.hasAttribute('aria-label'))!
    expect(defaultRetry).toBeDefined()
    await click(defaultRetry)
    await waitFor(() => retries.length === 2)
    expect(retries[1]).toEqual({ repoId: existingRepo.repoId, branch: undefined })
  })
})

describe('system Git credential-helper sign-in flow', () => {
  it('auto-requests login after adding an HTTPS credential with a host, shows pending, then success', async () => {
    const login = deferred<CredentialLoginResult>()
    const snapshot = (): HostSnapshot => ({ ...emptySnapshot, credentials: credential === undefined ? [] : [credential] })
    let credential: CredentialView | undefined
    const loginCalls: string[] = []
    const api = stubApi({
      state: async () => snapshot(),
      addCredential: async (input) => {
        credential = {
          credentialId: 'cred_host', name: input.name, type: input.type, username: input.username ?? null,
          host: input.host === null || input.host === undefined ? null : 'github.com',
          createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', secretSet: false,
        }
        return snapshot()
      },
      loginCredential: (credentialId) => { loginCalls.push(credentialId); return login.promise },
    })
    const container = await renderSettings(api)
    await click(buttonsNamed(container, zh.addCredential)[0]!)
    expect(fieldInput(container, zh.credentialHost)).toBeDefined()
    expect(container.textContent).toContain(zh.credentialHostHint)
    await typeInto(fieldInput(container, zh.credentialName), 'Work HTTPS')
    await typeInto(fieldInput(container, zh.credentialHost), 'https://github.com/acme/wiki.git')
    await typeInto(fieldInput(container, zh.credentialUsername), 'alice')
    await click(buttonsNamed(container, zh.save)[0]!)
    await waitFor(() => loginCalls.length === 1)
    expect(loginCalls).toEqual(['cred_host'])
    await waitFor(() => (container.textContent?.includes(zh.loginPending) ?? false))
    expect(container.querySelector('[role="status"][aria-busy="true"]')?.textContent).toContain(zh.loginPending)
    const busyLogin = buttonsNamed(container, zh.loginPending)[0]
    expect(busyLogin).toBeDefined()
    expect(busyLogin?.disabled).toBe(true)
    expect(busyLogin?.getAttribute('aria-busy')).toBe('true')
    expect(container.textContent).toContain('github.com')

    credential = { ...credential!, username: 'alice', secretSet: true }
    await act(async () => { login.resolve({ ok: true, message: 'saved', snapshot: snapshot() }); await login.promise })
    await waitFor(() => container.textContent?.includes(zh.loginSucceeded) ?? false)
    expect(container.textContent).toContain(zh.secretSet)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(container.querySelector('[role="status"][aria-busy="true"]')).toBeNull()
    expect(buttonsNamed(container, zh.systemLogin)).toHaveLength(1)
  })

  it('shows a readable error and opens the token guide after login fails, then retries from the credential button', async () => {
    let loginCalls = 0
    let succeed = false
    let credential: CredentialView = { ...httpsCredential, host: 'github.com', secretSet: false }
    const snapshot = (): HostSnapshot => ({ ...emptySnapshot, credentials: [credential] })
    const api = stubApi({
      state: async () => snapshot(),
      loginCredential: async () => {
        loginCalls += 1
        if (!succeed) return { ok: false, code: 'WIKI_AUTH_FAILED', message: 'system helper cancelled', snapshot: snapshot() }
        credential = { ...credential, secretSet: true }
        return { ok: true, message: 'saved', snapshot: snapshot() }
      },
    })
    const container = await renderSettings(api)
    await waitFor(() => container.textContent?.includes(credential.name) ?? false)
    expect(container.textContent).toContain('github.com')
    const trigger = buttonsNamed(container, zh.systemLogin)[0]
    expect(trigger).toBeDefined()
    await click(trigger!)
    await waitFor(() => container.querySelector('[role="dialog"]') !== null)
    expect(loginCalls).toBe(1)
    expect(container.textContent).toContain(zh.actionFailed)
    expect(container.textContent).toContain('system helper cancelled')
    expect(container.textContent).toContain(zh.credentialGuideTitle)
    expect(container.textContent).toContain(credential.name)

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!
    await click(buttonsNamed(dialog, zh.close)[0]!)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    succeed = true
    await click(buttonsNamed(container, zh.systemLogin)[0]!)
    await waitFor(() => container.textContent?.includes(zh.loginSucceeded) ?? false)
    expect(loginCalls).toBe(2)
    expect(container.textContent).toContain(zh.secretSet)
  })

  it('does not request system login without a host and opens the guide after saving an HTTPS credential', async () => {
    let loginCalls = 0
    const credentials: CredentialView[] = [{ ...httpsCredential, host: null, secretSet: false }]
    const snapshot = (): HostSnapshot => ({ ...emptySnapshot, credentials })
    const api = stubApi({
      state: async () => snapshot(),
      addCredential: async (input) => {
        credentials.push({
          credentialId: 'cred_no_host', name: input.name, type: input.type, username: input.username ?? null,
          host: input.host ?? null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', secretSet: false,
        })
        return snapshot()
      },
      loginCredential: async () => { loginCalls += 1; return { ok: true, message: 'unexpected', snapshot: snapshot() } },
    })
    const container = await renderSettings(api)
    await waitFor(() => container.textContent?.includes(httpsCredential.name) ?? false)
    expect(buttonsNamed(container, zh.systemLogin)).toHaveLength(0)
    await click(buttonsNamed(container, zh.addCredential)[0]!)
    expect(fieldInput(container, zh.credentialHost)).toBeDefined()
    const typeSelect = container.querySelector<HTMLSelectElement>('select')!
    await selectValue(typeSelect, 'ssh')
    expect(() => fieldInput(container, zh.credentialHost)).toThrow()
    await selectValue(typeSelect, 'https')
    expect(fieldInput(container, zh.credentialHost)).toBeDefined()
    await typeInto(fieldInput(container, zh.credentialName), 'No host HTTPS')
    await typeInto(fieldInput(container, zh.credentialUsername), 'alice')
    await click(buttonsNamed(container, zh.save)[0]!)
    await waitFor(() => dialogHeading(container) === zh.credentialGuideTitle)
    expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    expect(loginCalls).toBe(0)
    expect(container.textContent).toContain(zh.credentialGuideTitle)
  })
})

describe('credential username requirement', () => {
  it('blocks saving HTTPS with an empty username, allows SSH to stay blank, and lets legacy null usernames be filled', async () => {
    let addCalls = 0
    let added: { type: string; username: string | null | undefined } | undefined
    const credentials: CredentialView[] = [{ ...httpsCredential, username: null, host: null, secretSet: false }]
    const snapshot = (): HostSnapshot => ({ ...emptySnapshot, credentials })
    const api = stubApi({
      state: async () => snapshot(),
      addCredential: async (input) => {
        addCalls += 1
        added = { type: input.type, username: input.username }
        credentials.push({
          credentialId: 'cred_added', name: input.name, type: input.type, username: input.username ?? null,
          host: input.host ?? null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', secretSet: false,
        })
        return snapshot()
      },
    })
    const container = await renderSettings(api)
    await waitFor(() => container.textContent?.includes(httpsCredential.name) ?? false)

    await click(buttonsNamed(container, zh.editRepo)[0]!)
    const legacyUsername = fieldInput(container, zh.credentialUsername)
    expect(legacyUsername.value).toBe('')
    expect(legacyUsername.required).toBe(true)
    expect(legacyUsername.getAttribute('aria-required')).toBe('true')
    expect(container.textContent).toContain(zh.credentialUsernameHint)
    expect(buttonsNamed(container, zh.save)[0]!.disabled).toBe(true)
    await typeInto(legacyUsername, 'restored-user')
    expect(buttonsNamed(container, zh.save)[0]!.disabled).toBe(false)
    await click(buttonsNamed(container, zh.cancel)[0]!)

    await click(buttonsNamed(container, zh.addCredential)[0]!)
    await typeInto(fieldInput(container, zh.credentialName), 'New HTTPS')
    expect(buttonsNamed(container, zh.save)[0]!.disabled).toBe(true)
    expect(fieldInput(container, zh.credentialUsername).required).toBe(true)
    await click(buttonsNamed(container, zh.save)[0]!)
    expect(addCalls).toBe(0)
    await click(buttonsNamed(container, zh.cancel)[0]!)

    await click(buttonsNamed(container, zh.addCredential)[0]!)
    await typeInto(fieldInput(container, zh.credentialName), 'New SSH')
    await selectValue(container.querySelector<HTMLSelectElement>('select')!, 'ssh')
    expect(fieldInput(container, zh.credentialUsername).required).toBe(false)
    expect(buttonsNamed(container, zh.save)[0]!.disabled).toBe(false)
    await click(buttonsNamed(container, zh.save)[0]!)
    await waitFor(() => addCalls === 1)
    expect(added).toEqual({ type: 'ssh', username: null })
  })
})

describe('modal repository and credential forms', () => {
  it('opens add/edit forms as accessible dialogs, traps focus, closes with Escape or overlay and restores focus', async () => {
    const api = stubApi({ state: async () => ({ ...emptySnapshot, repos: [existingRepo], credentials: [httpsCredential] }) })
    const container = await renderSettings(api)
    await waitFor(() => container.textContent?.includes(existingRepo.name) ?? false)
    expect(dialogOf(container)).toBeNull()
    expect(container.querySelectorAll('input').length).toBe(0)

    const addRepoButton = buttonsNamed(container, zh.addRepo)[0]!
    addRepoButton.focus()
    await click(addRepoButton)
    expect(dialogHeading(container)).toBe(zh.addRepoTitle)
    expect(dialogOf(container)?.getAttribute('aria-modal')).toBe('true')
    expect(dialogOf(container)?.getAttribute('aria-labelledby')).toBe('vicissitude-plume-repo-form-title')
    expect(document.getElementById('vicissitude-plume-repo-form-title')?.textContent).toBe(zh.addRepoTitle)
    expect(dialogOf(container)?.closest('section')).toBeNull()
    expect(container.querySelector('h4')).toBeNull()
    expect(document.activeElement).toBe(fieldInput(container, zh.name))

    const dialog = dialogOf(container)!
    dialog.focus()
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })) })
    expect(dialog.contains(document.activeElement)).toBe(true)
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })) })
    expect(dialog.contains(document.activeElement)).toBe(true)

    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(dialogOf(container)).toBeNull()
    expect(document.activeElement).toBe(addRepoButton)

    await click(addRepoButton)
    const overlay = dialogOf(container)!.parentElement!
    await act(async () => { overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })) })
    expect(dialogOf(container)).toBeNull()
    expect(document.activeElement).toBe(addRepoButton)

    const editRepoButton = buttonsNamed(container, zh.editRepo)[0]!
    editRepoButton.focus()
    await click(editRepoButton)
    expect(dialogHeading(container)).toBe(zh.editRepoTitle)
    expect(fieldInput(container, zh.name).value).toBe(existingRepo.name)
    await click(buttonsNamed(dialogOf(container)!, zh.close)[0]!)
    expect(dialogOf(container)).toBeNull()
    expect(document.activeElement).toBe(editRepoButton)

    const addCredentialButton = buttonsNamed(container, zh.addCredential)[0]!
    addCredentialButton.focus()
    await click(addCredentialButton)
    expect(dialogHeading(container)).toBe(zh.addCredential)
    expect(dialogOf(container)?.getAttribute('aria-labelledby')).toBe('vicissitude-plume-credential-form-title')
    expect(document.activeElement).toBe(fieldInput(container, zh.credentialName))
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(dialogOf(container)).toBeNull()
    expect(document.activeElement).toBe(addCredentialButton)

    const credentialEditButtons = buttonsNamed(container, zh.editRepo)
    expect(credentialEditButtons).toHaveLength(2)
    const editCredentialButton = credentialEditButtons[1]!
    editCredentialButton.focus()
    await click(editCredentialButton)
    expect(dialogHeading(container)).toBe(zh.editCredential)
    expect(fieldInput(container, zh.credentialName).value).toBe(httpsCredential.name)
  })

  it('stays open while busy, shows test-connection feedback inside, and clears state on close or save failure', async () => {
    const pending = deferred<HostSnapshot>()
    let testResult = { ok: false, message: 'cannot reach remote' }
    let failure: string | undefined
    const api = stubApi({
      state: async () => emptySnapshot,
      testConnection: async () => testResult,
      addRepo: async () => {
        if (failure !== undefined) throw new VicissitudePlumeRemoteError('vicissitudePlume/WIKI_GIT_FAILED', failure)
        return pending.promise
      },
    })
    const container = await renderSettings(api)
    await click(buttonsNamed(container, zh.addRepo)[0]!)
    await typeInto(fieldInput(container, zh.name), 'Busy Wiki')
    await typeInto(fieldInput(container, zh.location), 'https://example.test/x.git')

    await click(buttonsNamed(dialogOf(container)!, zh.testConnection)[0]!)
    await waitFor(() => dialogOf(container)?.textContent?.includes('cannot reach remote') ?? false)
    expect(dialogOf(container)?.textContent).toContain(zh.testFail)
    testResult = { ok: true, message: 'remote reachable (0 refs)' }
    await click(buttonsNamed(dialogOf(container)!, zh.testConnection)[0]!)
    await waitFor(() => dialogOf(container)?.textContent?.includes('remote reachable (0 refs)') ?? false)
    expect(dialogOf(container)?.textContent).toContain(zh.testOk)

    await click(buttonsNamed(dialogOf(container)!, zh.save)[0]!)
    expect(dialogOf(container)?.getAttribute('aria-busy')).toBe('true')
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(dialogOf(container)).not.toBeNull()
    await act(async () => { dialogOf(container)!.parentElement!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })) })
    expect(dialogOf(container)).not.toBeNull()
    expect(buttonsNamed(dialogOf(container)!, zh.close)[0]!.disabled).toBe(true)

    await act(async () => { pending.resolve(emptySnapshot); await pending.promise })
    await waitFor(() => dialogOf(container) === null)
    expect(container.textContent).toContain(zh.addRepoDone)

    await click(buttonsNamed(container, zh.addRepo)[0]!)
    expect(fieldInput(container, zh.name).value).toBe('')
    expect(fieldInput(container, zh.location).value).toBe('')
    expect(dialogOf(container)?.textContent).not.toContain('remote reachable (0 refs)')

    await typeInto(fieldInput(container, zh.name), 'Failing Wiki')
    await typeInto(fieldInput(container, zh.location), 'https://example.test/fail.git')
    failure = 'remote rejected the request'
    await click(buttonsNamed(dialogOf(container)!, zh.save)[0]!)
    await waitFor(() => dialogOf(container)?.textContent?.includes('remote rejected the request') ?? false)
    expect(dialogHeading(container)).toBe(zh.addRepoTitle)
    expect(dialogOf(container)?.querySelector('[role="alert"]')?.textContent).toContain('remote rejected the request')
    expect(fieldInput(container, zh.name).value).toBe('Failing Wiki')
    await click(buttonsNamed(dialogOf(container)!, zh.cancel)[0]!)
    expect(dialogOf(container)).toBeNull()
    await click(buttonsNamed(container, zh.addRepo)[0]!)
    expect(fieldInput(container, zh.name).value).toBe('')
  })
})

describe('manual pull code and rebuild index controls', () => {
  it('pulls the current browser branch with a busy button, reloads list/current page/lint, and shows failures', async () => {
    const pullDeferred = deferred<HostSnapshot>()
    const pullCalls: { repoId: string; branch: string | undefined }[] = []
    let snapshot: HostSnapshot = { ...emptySnapshot, repos: [existingRepo] }
    let pulled = false
    let failPull = false
    let browseCalls = 0
    let readCalls = 0
    let lintCalls = 0
    const pulledHead = 'f'.repeat(40)
    const pulledRepo: RepoView = { ...existingRepo, head: pulledHead }
    const lintOf = (pageCount: number): LintResult => ({
      repoId: existingRepo.repoId, branch: 'main', head: pulled ? pulledHead : existingRepo.head ?? '',
      availableBranches: ['main'], ok: true, issues: [], advisory: [], counts: {},
      index: { exists: true, fresh: true, pages: pageCount, builtAt: null }, pageCount, sourceCount: 0,
    })
    const api = stubApi({
      state: async () => snapshot,
      pullRepo: async (repoId, _signal, branch) => {
        pullCalls.push({ repoId, branch })
        if (failPull) throw new VicissitudePlumeRemoteError('vicissitudePlume/WIKI_GIT_FAILED', 'pull rejected by remote')
        return await pullDeferred.promise
      },
      browse: async (input) => {
        browseCalls += 1
        return {
          repoId: input.repoId, branch: input.branch ?? 'main', head: pulled ? pulledHead : existingRepo.head ?? '',
          availableBranches: ['main'], pages: pulled ? [pageOne, pageTwo] : [pageOne],
        }
      },
      read: async () => {
        readCalls += 1
        return pageReadOf(pageOne, pulled ? 'NEW BODY AFTER PULL' : 'OLD BODY BEFORE PULL')
      },
      lint: async () => {
        lintCalls += 1
        return lintOf(pulled ? 2 : 1)
      },
    })
    const container = await mount(createElement(WikiBrowserPage, { api, t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes(pageOne.title))!)
    await waitFor(() => container.textContent?.includes('OLD BODY BEFORE PULL') ?? false)
    await click(buttonsNamed(container, zh.runLint)[0]!)
    await waitFor(() => lintCalls === 1)
    const pullButton = (): HTMLButtonElement =>
      buttonsNamed(container, zh.pullRepo)[0] ?? buttonsNamed(container, zh.pullingRepo)[0]!
    expect(pullButton()).toBeDefined()
    expect(pullButton().textContent?.trim()).toBe(zh.pullRepo)
    await click(pullButton())
    await waitFor(() => pullCalls.length === 1)
    expect(pullCalls[0]).toEqual({ repoId: existingRepo.repoId, branch: 'main' })
    expect(pullButton().disabled).toBe(true)
    expect(pullButton().getAttribute('aria-busy')).toBe('true')
    expect(pullButton().textContent?.trim()).toBe(zh.pullingRepo)
    await click(pullButton())
    expect(pullCalls).toHaveLength(1)

    pulled = true
    snapshot = { ...emptySnapshot, repos: [pulledRepo] }
    await act(async () => { pullDeferred.resolve(snapshot); await pullDeferred.promise })
    await waitFor(() => container.textContent?.includes(pageTwo.title) ?? false)
    await waitFor(() => container.textContent?.includes('NEW BODY AFTER PULL') ?? false)
    await waitFor(() => lintCalls >= 2)
    expect(container.textContent).not.toContain('OLD BODY BEFORE PULL')
    expect(readCalls).toBeGreaterThanOrEqual(2)
    expect(browseCalls).toBeGreaterThanOrEqual(2)
    expect(container.textContent).toContain(zh.pullDone)
    await waitFor(() => !pullButton().disabled)
    expect(pullButton().getAttribute('aria-busy')).toBeNull()
    expect(pullButton().textContent?.trim()).toBe(zh.pullRepo)

    failPull = true
    await click(pullButton())
    await waitFor(() => container.textContent?.includes('pull rejected by remote') ?? false)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('pull rejected by remote')
    expect(pullButton().disabled).toBe(false)
    expect(pullButton().textContent?.trim()).toBe(zh.pullRepo)
  })

  it('pulls a repository from its settings card with busy/aria-busy, refreshed snapshot, success notice, and visible errors', async () => {
    const pullDeferred = deferred<HostSnapshot>()
    let snapshot: HostSnapshot = {
      ...emptySnapshot,
      repos: [{
        ...existingRepo, status: 'sync-pending', commitsAhead: 2, lastError: 'old sync error',
        sync: { state: 'pending', lastError: 'old sync error', lastErrorCode: 'WIKI_GIT_FAILED', lastAttemptAt: '2026-01-01T00:00:00.000Z', commitsAhead: 2 },
      }],
    }
    const pulledRepo: RepoView = {
      ...existingRepo, status: 'ready', commitsAhead: 0, lastError: null,
      sync: { state: 'synced', lastError: null, lastErrorCode: null, lastAttemptAt: '2026-01-02T00:00:00.000Z', commitsAhead: 0 },
    }
    let calls = 0
    let failPull = false
    const api = stubApi({
      state: async () => snapshot,
      pullRepo: async (repoId, _signal, branch) => {
        calls += 1
        expect(repoId).toBe(existingRepo.repoId)
        expect(branch).toBeUndefined()
        if (failPull) throw new VicissitudePlumeRemoteError('vicissitudePlume/WIKI_AUTH_FAILED', 'pull failed: authentication')
        return await pullDeferred.promise
      },
    })
    const container = await renderSettings(api)
    await waitFor(() => container.textContent?.includes(zh.commitsAhead + ': 2') ?? false)
    const pullButton = (): HTMLButtonElement =>
      buttonsNamed(container, zh.pullRepo)[0] ?? buttonsNamed(container, zh.pullingRepo)[0]!
    expect(pullButton()).toBeDefined()
    await click(pullButton())
    await waitFor(() => calls === 1)
    expect(pullButton().disabled).toBe(true)
    expect(pullButton().getAttribute('aria-busy')).toBe('true')
    expect(pullButton().textContent?.trim()).toBe(zh.pullingRepo)
    await click(pullButton())
    expect(calls).toBe(1)

    snapshot = { ...emptySnapshot, repos: [pulledRepo] }
    await act(async () => { pullDeferred.resolve(snapshot); await pullDeferred.promise })
    await waitFor(() => container.textContent?.includes(zh.pullDone) ?? false)
    await waitFor(() => container.textContent?.includes(zh.commitsAhead + ': 0') ?? false)
    expect(container.textContent).not.toContain('old sync error')
    expect(pullButton().disabled).toBe(false)
    expect(pullButton().getAttribute('aria-busy')).toBeNull()
    expect(pullButton().textContent?.trim()).toBe(zh.pullRepo)

    failPull = true
    await click(pullButton())
    await waitFor(() => container.textContent?.includes('pull failed: authentication') ?? false)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('pull failed: authentication')
    expect(pullButton().disabled).toBe(false)
    expect(pullButton().textContent?.trim()).toBe(zh.pullRepo)
  })
})


describe('Wiki browser knowledge graph view', () => {
  const pageThree: PageSummary = {
    pageId: 'pg_three', path: 'wiki/three.md', title: 'Page Three', kind: 'note', status: 'active',
    revision: 'c'.repeat(40), aliases: ['third'], sources: [],
  }
  const graphOf = (includeArchived: boolean): WikiGraph => ({
    repoId: existingRepo.repoId, branch: 'main', head: existingRepo.head ?? '', availableBranches: ['main'], includeArchived,
    nodes: [
      { pageId: pageOne.pageId, title: pageOne.title, path: pageOne.path, kind: 'topic', status: 'active', aliases: [], degree: 1, inDegree: 0, outDegree: 1, linkCount: 1, backlinkCount: 0, sourceCount: 0, orphan: false },
      { pageId: pageTwo.pageId, title: pageTwo.title, path: pageTwo.path, kind: 'topic', status: 'active', aliases: [], degree: 1, inDegree: 1, outDegree: 0, linkCount: 0, backlinkCount: 1, sourceCount: 0, orphan: false },
      { pageId: pageThree.pageId, title: pageThree.title, path: pageThree.path, kind: 'note', status: 'active', aliases: ['third'], degree: 0, inDegree: 0, outDegree: 0, linkCount: 0, backlinkCount: 0, sourceCount: 0, orphan: true },
    ],
    links: [{ source: pageOne.pageId, target: pageTwo.pageId, label: 'Page Two' }],
    sourceLinks: [],
    kinds: [{ kind: 'topic', count: 2 }, { kind: 'note', count: 1 }],
    stats: { pageCount: 3, linkCount: 1, orphanCount: 1, sourceCount: 0 },
  })
  const browserApi = (graphCalls: { repoId: string; branch: string | undefined; includeArchived: boolean | undefined }[], reads: string[]) => stubApi({
    state: async () => ({ ...emptySnapshot, repos: [existingRepo] }),
    browse: async input => ({ repoId: input.repoId, branch: input.branch ?? 'main', head: existingRepo.head ?? '', availableBranches: ['main'], pages: [pageOne, pageTwo, pageThree] }),
    read: async input => { reads.push(input.ref); return pageReadOf(pageOne, 'BODY:' + input.ref) },
    graph: async input => { graphCalls.push({ repoId: input.repoId, branch: input.branch, includeArchived: input.includeArchived }); return graphOf(input.includeArchived === true) },
  })

  it('switches page/graph views, renders real link and dashed helper lines, and opens a clicked node as a page', async () => {
    const graphCalls: { repoId: string; branch: string | undefined; includeArchived: boolean | undefined }[] = []
    const reads: string[] = []
    const container = await mount(createElement(WikiBrowserPage, { api: browserApi(graphCalls, reads), t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    expect(container.querySelector('.vicissitude-plume-browser-layout')).not.toBeNull()
    await click(buttonsNamed(container, zh.viewGraph)[0]!)
    await waitFor(() => graphCalls.length === 1)
    expect(graphCalls[0]).toEqual({ repoId: existingRepo.repoId, branch: 'main', includeArchived: false })
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
    expect(container.querySelector('.vicissitude-plume-browser-layout')).toBeNull()
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toContain('3 个页面')
    expect(container.textContent).toContain('topic (2)')
    expect(container.textContent).toContain('note (1)')
    expect(container.querySelectorAll('path.vicissitude-plume-edge-aux').length).toBe(1)
    expect(container.querySelectorAll('path.vicissitude-plume-edge-real').length).toBe(1)
    expect(buttonsNamed(container, zh.graphLocal)[0]!.disabled).toBe(true)
    const svg = container.querySelector('svg.vicissitude-plume-graph-svg')!
    const beforeViewBox = svg.getAttribute('viewBox')
    await act(async () => {
      svg.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 100, clientY: 100 }))
      svg.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, button: 0, clientX: 140, clientY: 120 }))
      svg.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, button: 0, clientX: 140, clientY: 120 }))
      await Promise.resolve()
    })
    await waitFor(() => svg.getAttribute('viewBox') !== beforeViewBox)
    expect(container.querySelectorAll('[data-graph-node]').length).toBe(3)
    await click(container.querySelector('[data-graph-node="' + pageOne.pageId + '"]')!)
    await waitFor(() => reads.includes(pageOne.pageId))
    await waitFor(() => container.textContent?.includes('BODY:' + pageOne.pageId) ?? false)
    expect(container.querySelector('[data-graph-node]')).toBeNull()
    expect(buttonsNamed(container, zh.viewPages)[0]!.getAttribute('aria-pressed')).toBe('true')
  })

  it('filters by kind, search and orphans, toggles helper links/archived, and zooms/fits the graph', async () => {
    const graphCalls: { repoId: string; branch: string | undefined; includeArchived: boolean | undefined }[] = []
    const reads: string[] = []
    const container = await mount(createElement(WikiBrowserPage, { api: browserApi(graphCalls, reads), t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    await click(buttonsNamed(container, zh.viewGraph)[0]!)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
    const noteBox = container.querySelector<HTMLInputElement>('input[aria-label="' + zh.graphKindToggle.replace('{kind}', 'note') + '"]')!
    await click(noteBox)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 2)
    expect(container.querySelector('[data-graph-node="' + pageThree.pageId + '"]')).toBeNull()
    await click(noteBox)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
    const searchBox = container.querySelector<HTMLInputElement>('input[type="search"]')!
    await typeInto(searchBox, 'Page Three')
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 1)
    expect(container.querySelector('[data-graph-node]')?.getAttribute('data-graph-node')).toBe(pageThree.pageId)
    expect(container.textContent).toContain('匹配 1 个节点')
    await typeInto(searchBox, '')
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
    const orphanBox = fieldInput(container, zh.graphShowOrphans)
    await click(orphanBox)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 2)
    expect(container.querySelector('[data-graph-node="' + pageThree.pageId + '"]')).toBeNull()
    await click(orphanBox)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
    expect(container.querySelectorAll('path.vicissitude-plume-edge-aux').length).toBe(1)
    const folderBox = fieldInput(container, zh.graphShowFolderLinks)
    await click(folderBox)
    await waitFor(() => container.querySelectorAll('path.vicissitude-plume-edge-aux').length === 0)
    expect(container.querySelectorAll('path').length).toBe(1)
    await click(folderBox)
    await waitFor(() => container.querySelectorAll('path.vicissitude-plume-edge-aux').length === 1)
    const zoomIn = container.querySelector<HTMLButtonElement>('button[aria-label="' + zh.graphZoomIn + '"]')!
    await click(zoomIn)
    await waitFor(() => container.textContent?.includes('125%') ?? false)
    await click(zoomIn)
    await waitFor(() => container.textContent?.includes('156%') ?? false)
    await click(buttonsNamed(container, zh.graphFit)[0]!)
    await waitFor(() => container.textContent?.includes('100%') ?? false)
    const archiveBox = fieldInput(container, zh.includeArchived)
    await click(archiveBox)
    await waitFor(() => graphCalls.length >= 2)
    expect(graphCalls[graphCalls.length - 1]?.includeArchived).toBe(true)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
  })

  it('re-centers on the selected page for local graph and disables local when no page is selected', async () => {
    const graphCalls: { repoId: string; branch: string | undefined; includeArchived: boolean | undefined }[] = []
    const reads: string[] = []
    const container = await mount(createElement(WikiBrowserPage, { api: browserApi(graphCalls, reads), t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    await click(buttonsNamed(container, zh.viewGraph)[0]!)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
    expect(buttonsNamed(container, zh.graphLocal)[0]!.disabled).toBe(true)
    await click(buttonsNamed(container, zh.viewPages)[0]!)
    await waitFor(() => container.querySelector('.vicissitude-plume-browser-layout') !== null)
    await click(Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes(pageOne.title))!)
    await waitFor(() => container.textContent?.includes('BODY:' + pageOne.pageId) ?? false)
    await click(buttonsNamed(container, zh.viewGraph)[0]!)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
    const local = buttonsNamed(container, zh.graphLocal)[0]!
    expect(local.disabled).toBe(false)
    await click(fieldInput(container, zh.graphShowFolderLinks))
    await click(local)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 2)
    expect(buttonsNamed(container, zh.graphLocal)[0]!.getAttribute('aria-pressed')).toBe('true')
    expect(container.textContent).toContain('局部中心：Page One')
    const depth = container.querySelector<HTMLSelectElement>('select[aria-label="' + zh.graphDepth + '"]')!
    expect(depth.disabled).toBe(false)
    expect(depth.value).toBe('1')
    await click(buttonsNamed(container, zh.graphGlobal)[0]!)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
  })

  it('shows a graph load alert and recovers after retry', async () => {
    let fail = true
    const api = stubApi({
      state: async () => ({ ...emptySnapshot, repos: [existingRepo] }),
      browse: async input => ({ repoId: input.repoId, branch: input.branch ?? 'main', head: existingRepo.head ?? '', availableBranches: ['main'], pages: [pageOne, pageTwo, pageThree] }),
      graph: async () => { if (fail) throw new VicissitudePlumeRemoteError('vicissitudePlume/WIKI_STORE_UNAVAILABLE', 'graph unavailable'); return graphOf(false) },
    })
    const container = await mount(createElement(WikiBrowserPage, { api, t: tOf(zh) } as never))
    await waitFor(() => container.textContent?.includes(pageOne.title) ?? false)
    await click(buttonsNamed(container, zh.viewGraph)[0]!)
    await waitFor(() => container.textContent?.includes('graph unavailable') ?? false)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('graph unavailable')
    fail = false
    const retry = buttonsNamed(container, zh.pickerRetry)[0]!
    expect(retry).toBeDefined()
    await click(retry)
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
  it('updates viewBox during pan without re-rendering the graph tree', async () => {
    const api = stubApi({ graph: async () => graphOf(false) })
    const baseT = tOf(zh)
    let sectionRenderCalls = 0
    const countingT = ((key: string) => {
      if (key === 'viewGraph') sectionRenderCalls += 1
      return baseT(key as never)
    }) as typeof baseT
    const container = await mount(createElement(WikiGraphView, { api, t: countingT, repoId: 'repo_1', branch: 'main', includeArchived: false, selectedPageId: pageOne.pageId, onOpenPage: () => {}, onChangeArchived: () => {} } as never))
    await waitFor(() => container.querySelectorAll('[data-graph-node]').length === 3)
    const svg = container.querySelector<SVGSVGElement>('svg.vicissitude-plume-graph-svg')!
    const before = svg.getAttribute('viewBox')
    const callsBefore = sectionRenderCalls
    await act(async () => {
      svg.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 200, clientY: 200 }))
      for (let i = 1; i <= 20; i++) svg.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: 200 + i * 5, clientY: 200 + i * 3 }))
      await new Promise(resolve => setTimeout(resolve, 60))
    })
    expect(sectionRenderCalls - callsBefore).toBe(0)
    expect(svg.getAttribute('viewBox')).not.toBe(before)
    expect(container.querySelectorAll('[data-graph-node]').length).toBe(3)
    await act(async () => {
      svg.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 260 }))
    })
  })
})
