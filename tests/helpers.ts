import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { CredentialKey, CredentialRecord } from '@deepseek-ai/dsh-credentials/types'
import { StateStore, DEFAULT_IDENTITY } from '../src/state.ts'
import { CredentialService, type CredentialsPort } from '../src/repo/credentials.ts'
import { GitAskpass } from '../src/repo/git.ts'
import { RepoManager } from '../src/repo/manager.ts'
import { SearchService } from '../src/wiki/search.ts'
import { WikiService } from '../src/wiki/service.ts'
import { SessionLocator } from '../src/session/locator.ts'
import { SessionBindings } from '../src/session/bindings.ts'
import { ToolGate } from '../src/session/tool-gate.ts'
import { runGit } from '../src/repo/git.ts'
import { identityArgs } from '../src/repo/gitRepo.ts'

export class MemoryCredentials implements CredentialsPort {
  readonly records = new Map<string, CredentialRecord>()
  async readRecord(key: CredentialKey): Promise<CredentialRecord | undefined> { return this.records.get(String(key)) }
  async describeRecord(key: CredentialKey): Promise<{ readonly configured: boolean }> { return { configured: this.records.has(String(key)) } }
  async modifyRecord(key: CredentialKey, mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>): Promise<CredentialRecord | undefined> {
    const next = await mutate(this.records.get(String(key)))
    if (next !== undefined) this.records.set(String(key), next)
    return next
  }
  async deleteRecord(key: CredentialKey): Promise<void> { this.records.delete(String(key)) }
}

export interface Harness {
  readonly root: string
  readonly stateDir: string
  readonly ctx: Context
  readonly store: StateStore
  readonly credentials: CredentialService
  readonly port: MemoryCredentials
  readonly askpass: GitAskpass
  readonly manager: RepoManager
  readonly search: SearchService
  readonly wiki: WikiService
  readonly locator: SessionLocator
  readonly bindings: SessionBindings
  readonly gate: ToolGate
  readonly identity: { current: typeof DEFAULT_IDENTITY }
  readonly cleanup: () => Promise<void>
}

export async function createHarness(): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'vicissitude-plume-'))
  const stateDir = join(root, 'state')
  const ctx = new Context()
  const port = new MemoryCredentials()
  ;(ctx as unknown as { provide(key: string, value: unknown): void }).provide('credentials', port)
  const store = new StateStore(stateDir)
  await store.ready
  const credentials = new CredentialService(ctx, store)
  const askpass = new GitAskpass(stateDir)
  const identity = { current: { ...DEFAULT_IDENTITY } }
  const manager = new RepoManager({ stateDir, store, credentials, askpass, identity: () => identity.current })
  const search = new SearchService(manager)
  const wiki = new WikiService(manager, search)
  const locator = new SessionLocator(ctx)
  const bindings = new SessionBindings(store, locator)
  const gate = new ToolGate(ctx, bindings)
  return {
    root, stateDir, ctx, store, credentials, port, askpass, manager, search, wiki, locator, bindings, gate, identity,
    cleanup: async () => {
      gate.dispose()
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    },
  }
}

export async function git(dir: string, args: readonly string[]): Promise<string> {
  const result = await runGit(args, { cwd: dir })
  return result.stdout.toString('utf8').trim()
}

export async function commitAll(dir: string, message: string): Promise<string> {
  await runGit(['add', '-A'], { cwd: dir })
  await runGit([...identityArgs({ name: 'Test Author', email: 'test@example.com' }), 'commit', '--no-verify', '-m', message], { cwd: dir })
  return await git(dir, ['rev-parse', 'HEAD'])
}

export async function createBareRemote(root: string, name = 'remote.git'): Promise<string> {
  const path = join(root, name)
  await runGit(['init', '--bare', '-b', 'main', path], { cwd: root })
  return path
}

export function recordOf(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>
}