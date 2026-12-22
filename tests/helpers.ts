import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { CredentialKey, CredentialRecord } from '@deepseek-ai/dsh-credentials/types'
import { StateStore } from '../src/state.ts'
import { CredentialService, type CredentialsPort } from '../src/repo/credentials.ts'
import { GitAskpass } from '../src/repo/git.ts'
import { RepoManager } from '../src/repo/manager.ts'
import { SearchService } from '../src/wiki/search.ts'
import { WikiService } from '../src/wiki/service.ts'
import { SessionLocator } from '../src/session/locator.ts'
import { SessionBindings } from '../src/session/bindings.ts'
import { ToolGate } from '../src/session/tool-gate.ts'
import { runGit } from '../src/repo/git.ts'

// Keep every Host test on a throwaway Git config: global/system identity is
// never the real user's, and tests can explicitly withhold it.
const testGitConfigDir = mkdtempSync(join(tmpdir(), 'vicissitude-plume-gitconfig-'))
writeFileSync(join(testGitConfigDir, 'gitconfig'), [
  '[user]',
  '\tname = Test User',
  '\temail = test@example.com',
  '',
].join('\n'), 'utf8')
process.env.GIT_CONFIG_GLOBAL = join(testGitConfigDir, 'gitconfig')
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.once('exit', () => rmSync(testGitConfigDir, { recursive: true, force: true }))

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
  const manager = new RepoManager({ stateDir, store, credentials, askpass })
  const search = new SearchService(manager)
  const wiki = new WikiService(manager, search)
  const locator = new SessionLocator(ctx)
  const bindings = new SessionBindings(store, locator)
  const gate = new ToolGate(ctx, bindings)
  return {
    root, stateDir, ctx, store, credentials, port, askpass, manager, search, wiki, locator, bindings, gate,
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
  await runGit(['commit', '--no-verify', '-m', message], { cwd: dir })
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

const IDENTITY_ENV_KEYS = [
  'GIT_CONFIG_GLOBAL', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL',
  'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL',
  'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0',
] as const

/** Run a check where neither Git config nor author/committer env supplies an identity. */
export async function withoutGitIdentity<T>(run: () => Promise<T>): Promise<T> {
  const saved = new Map(IDENTITY_ENV_KEYS.map(key => [key, process.env[key]]))
  const dir = await mkdtemp(join(tmpdir(), 'vicissitude-plume-no-identity-'))
  const emptyConfig = join(dir, 'gitconfig')
  await writeFile(emptyConfig, '', 'utf8')
  process.env.GIT_CONFIG_GLOBAL = emptyConfig
  process.env.GIT_CONFIG_NOSYSTEM = '1'
  process.env.GIT_CONFIG_COUNT = '1'
  process.env.GIT_CONFIG_KEY_0 = 'user.useConfigOnly'
  process.env.GIT_CONFIG_VALUE_0 = 'true'
  delete process.env.GIT_AUTHOR_NAME
  delete process.env.GIT_AUTHOR_EMAIL
  delete process.env.GIT_COMMITTER_NAME
  delete process.env.GIT_COMMITTER_EMAIL
  delete process.env.EMAIL
  try {
    return await run()
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
