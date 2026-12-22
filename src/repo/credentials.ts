/**
 * Git credential profiles. Metadata (id, display name, type, username) lives
 * in plugin state; the secret itself only ever lives in the DSH credentials
 * service. No secret is returned to the Client or written to a file or log.
 * @module @trisetide/vicissitude-plume/repo/credentials
 */

import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { CredentialKey, CredentialRecord } from '@deepseek-ai/dsh-credentials/types'
import { WikiError, errorCode, errorMessage } from '../errors.ts'
import { nowIso, type StateStore } from '../state.ts'
import type { CredentialMeta, CredentialView } from '../types.ts'
import { redactText, runGit } from './git.ts'
import { normalizeCredentialHost } from './host.ts'

export const CREDENTIAL_SCOPE = 'vicissitude-plume'

export interface CredentialsPort {
  readRecord(key: CredentialKey): Promise<CredentialRecord | undefined>
  describeRecord(key: CredentialKey): Promise<{ readonly configured: boolean }>
  modifyRecord(
    key: CredentialKey,
    mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>,
  ): Promise<CredentialRecord | undefined>
  deleteRecord(key: CredentialKey): Promise<void>
}

export interface CredentialInput {
  readonly name: string
  readonly type: 'https' | 'ssh'
  readonly username?: string | null
  /** Optional Git server hostname or https URL; normalized before storage. */
  readonly host?: string | null
}

/** Result of one system Git credential-helper sign-in attempt. */
export interface CredentialLoginOutcome {
  readonly ok: boolean
  readonly message: string
  readonly code?: string
}

function loginFailure(code: string, message: string): CredentialLoginOutcome {
  return { ok: false, code, message }
}

function credentialUsername(input: CredentialInput): string | null {
  const username = input.username === undefined || input.username === null ? '' : input.username.trim()
  if (input.type === 'https' && username === '') {
    throw new WikiError('WIKI_INVALID_INPUT', 'username is required for HTTPS credentials')
  }
  return username === '' ? null : username
}

function parseCredentialFill(output: string): { username: string | undefined; password: string | undefined } {
  let username: string | undefined
  let password: string | undefined
  for (const line of output.split(/\r?\n/)) {
    const separator = line.indexOf('=')
    if (separator <= 0) continue
    const key = line.slice(0, separator)
    const value = line.slice(separator + 1)
    if (key === 'username') username = value
    else if (key === 'password') password = value
  }
  return { username, password }
}

function parseSecret(record: CredentialRecord | undefined): string | undefined {
  if (record === undefined || record.kind !== 'grant') return undefined
  const payload = record.payload
  if (typeof payload !== 'object' || payload === null) return undefined
  const secret = (payload as { secret?: unknown }).secret
  return typeof secret === 'string' && secret !== '' ? secret : undefined
}

/** Host-side credential metadata and secret seam. */
export class CredentialService {
  constructor(private readonly ctx: Context, private readonly store: StateStore) {}

  private port(): CredentialsPort | undefined {
    return this.ctx.get('credentials') as CredentialsPort | undefined
  }

  private key(credentialId: string): CredentialKey {
    return credentialKey(CREDENTIAL_SCOPE, credentialId)
  }

  private requirePort(): CredentialsPort {
    const port = this.port()
    if (port === undefined) {
      throw new WikiError('WIKI_CREDENTIAL_STORE_UNAVAILABLE', 'DSH credentials service is not available in this profile')
    }
    return port
  }

  async hasSecret(credentialId: string): Promise<boolean> {
    const port = this.port()
    if (port === undefined) return false
    try {
      return (await port.describeRecord(this.key(credentialId))).configured
    } catch {
      return false
    }
  }

  async readSecret(credentialId: string): Promise<string | undefined> {
    const port = this.port()
    if (port === undefined) return undefined
    try {
      return parseSecret(await port.readRecord(this.key(credentialId)))
    } catch {
      return undefined
    }
  }

  async listViews(): Promise<CredentialView[]> {
    const state = await this.store.read()
    return await Promise.all(state.credentials.map(async meta => ({
      ...meta,
      secretSet: meta.type === 'https' ? await this.hasSecret(meta.credentialId) : false,
    })))
  }

  async create(input: CredentialInput): Promise<CredentialMeta> {
    const name = input.name.trim()
    if (name === '') throw new WikiError('WIKI_INVALID_INPUT', 'credential name is required')
    if (input.type !== 'https' && input.type !== 'ssh') throw new WikiError('WIKI_INVALID_INPUT', 'credential type must be https or ssh')
    const username = credentialUsername(input)
    const credentialId = `cred-${randomUUID().replace(/-/g, '').slice(0, 16)}`
    const now = nowIso()
    const host = normalizeCredentialHost(input.host)
    const meta: CredentialMeta = {
      credentialId,
      name,
      type: input.type,
      username,
      host,
      createdAt: now,
      updatedAt: now,
    }
    await this.store.mutate((draft) => { draft.credentials.push(meta) })
    return meta
  }

  async update(credentialId: string, input: CredentialInput): Promise<CredentialMeta> {
    const name = input.name.trim()
    if (name === '') throw new WikiError('WIKI_INVALID_INPUT', 'credential name is required')
    if (input.type !== 'https' && input.type !== 'ssh') throw new WikiError('WIKI_INVALID_INPUT', 'credential type must be https or ssh')
    const username = credentialUsername(input)
    const host = normalizeCredentialHost(input.host)
    let updated: CredentialMeta | undefined
    await this.store.mutate((draft) => {
      const index = draft.credentials.findIndex(entry => entry.credentialId === credentialId)
      if (index === -1) throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialId}`)
      const current = draft.credentials[index]!
      updated = {
        ...current,
        name,
        type: input.type,
        username,
        host,
        updatedAt: nowIso(),
      }
      draft.credentials[index] = updated
    })
    if (input.type === 'ssh') await this.clearSecret(credentialId)
    return updated!
  }

  async setSecret(credentialId: string, secret: string): Promise<void> {
    const state = await this.store.read()
    const meta = state.credentials.find(entry => entry.credentialId === credentialId)
    if (meta === undefined) throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialId}`)
    if (meta.type !== 'https') throw new WikiError('WIKI_INVALID_INPUT', 'only HTTPS credentials accept a stored secret; SSH uses ssh-agent')
    if (secret === '') {
      await this.clearSecret(credentialId)
      return
    }
    const port = this.requirePort()
    await port.modifyRecord(this.key(credentialId), async () => ({ kind: 'grant', payload: { secret } }))
  }

  async clearSecret(credentialId: string): Promise<void> {
    const port = this.port()
    if (port === undefined) return
    await port.deleteRecord(this.key(credentialId))
  }

  async delete(credentialId: string): Promise<void> {
    const state = await this.store.read()
    if (!state.credentials.some(entry => entry.credentialId === credentialId)) {
      throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialId}`)
    }
    const usedBy = state.repositories.filter(repo => repo.credentialRef === credentialId).map(repo => repo.name)
    if (usedBy.length > 0) {
      throw new WikiError('WIKI_CREDENTIAL_IN_USE', `credential is used by repositories: ${usedBy.join(', ')}`)
    }
    await this.store.mutate((draft) => {
      draft.credentials = draft.credentials.filter(entry => entry.credentialId !== credentialId)
    })
    await this.clearSecret(credentialId)
  }

  async secretFor(credentialRef: string | null): Promise<{ username: string; secret: string } | undefined> {
    if (credentialRef === null) return undefined
    const state = await this.store.read()
    const meta = state.credentials.find(entry => entry.credentialId === credentialRef)
    if (meta === undefined) throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialRef}`)
    if (meta.type !== 'https') return undefined
    const secret = await this.readSecret(credentialRef)
    if (secret === undefined) return undefined
    return { username: meta.username ?? 'git', secret }
  }

  private async storeSystemLogin(credentialId: string, username: string | null, secret: string): Promise<void> {
    await this.setSecret(credentialId, secret)
    const nextUsername = username === null ? '' : username.trim()
    if (nextUsername === '') return
    const state = await this.store.read()
    const current = state.credentials.find(entry => entry.credentialId === credentialId)
    if (current === undefined || current.username === nextUsername) return
    await this.store.mutate((draft) => {
      const index = draft.credentials.findIndex(entry => entry.credentialId === credentialId)
      if (index === -1) return
      const entry = draft.credentials[index]!
      draft.credentials[index] = { ...entry, username: nextUsername, updatedAt: nowIso() }
    })
  }

  /**
   * Try the system Git credential helper (GUI/terminal as configured by Git)
   * for an HTTPS credential and store the returned token through the DSH
   * credentials service. Never returns or logs the password.
   */
  async loginWithSystemGit(credentialId: string, stateDir: string, signal?: AbortSignal): Promise<CredentialLoginOutcome> {
    try {
      const state = await this.store.read()
      const meta = state.credentials.find(entry => entry.credentialId === credentialId)
      if (meta === undefined) return loginFailure('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialId}`)
      if (meta.type !== 'https') {
        return loginFailure('WIKI_INVALID_INPUT', 'system Git login is only available for HTTPS credentials; SSH uses ssh-agent')
      }
      if (meta.host === null || meta.host.trim() === '') {
        return loginFailure('WIKI_INVALID_INPUT', 'Git server address is required for system Git login; edit the credential and fill it in first')
      }
      let host: string
      try {
        host = normalizeCredentialHost(meta.host) ?? ''
      } catch (error: unknown) {
        return loginFailure(errorCode(error), errorMessage(error))
      }
      if (host === '') return loginFailure('WIKI_INVALID_INPUT', 'Git server address is required for system Git login')
      // Use a private directory and stop repository discovery before the
      // plugin stateDir: a parent worktree's local config must not decide
      // which credential helper runs.
      const loginDir = join(stateDir, 'git-login')
      await mkdir(loginDir, { recursive: true, mode: 0o700 })
      const request = ['protocol=https', `host=${host}`]
      if (meta.username !== null && meta.username.trim() !== '') request.push(`username=${meta.username.trim()}`)
      const result = await runGit(['credential', 'fill'], {
        cwd: loginDir,
        input: [...request, '', ''].join('\n'),
        timeoutMs: 120_000,
        env: {
          GIT_TERMINAL_PROMPT: '1',
          GCM_INTERACTIVE: 'always',
          GIT_CEILING_DIRECTORIES: stateDir,
        },
        ...(signal === undefined ? {} : { signal }),
      })
      const parsed = parseCredentialFill(result.stdout.toString('utf8'))
      if (parsed.password === undefined || parsed.password === '') {
        return loginFailure('WIKI_AUTH_FAILED', 'system Git credential helper did not provide an access token')
      }
      await this.storeSystemLogin(credentialId, parsed.username ?? null, parsed.password)
      return { ok: true, message: 'system Git login completed; the credential was saved' }
    } catch (error: unknown) {
      return loginFailure(errorCode(error), redactText(errorMessage(error)))
    }
  }
}
