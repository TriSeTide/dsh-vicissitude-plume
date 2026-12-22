/**
 * Git credential profiles. Metadata (id, display name, type, username) lives
 * in plugin state; the secret itself only ever lives in the DSH credentials
 * service. No secret is returned to the Client or written to a file or log.
 * @module @trisetide/vicissitude-plume/repo/credentials
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { CredentialKey, CredentialRecord } from '@deepseek-ai/dsh-credentials/types'
import { WikiError } from '../errors.ts'
import { nowIso, type StateStore } from '../state.ts'
import type { CredentialMeta, CredentialView } from '../types.ts'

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
    const credentialId = `cred-${randomUUID().replace(/-/g, '').slice(0, 16)}`
    const now = nowIso()
    const meta: CredentialMeta = {
      credentialId,
      name,
      type: input.type,
      username: input.username === undefined || input.username === null || input.username.trim() === '' ? null : input.username.trim(),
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
    let updated: CredentialMeta | undefined
    await this.store.mutate((draft) => {
      const index = draft.credentials.findIndex(entry => entry.credentialId === credentialId)
      if (index === -1) throw new WikiError('WIKI_CREDENTIAL_NOT_FOUND', `credential not found: ${credentialId}`)
      const current = draft.credentials[index]!
      updated = {
        ...current,
        name,
        type: input.type,
        username: input.username === undefined || input.username === null || input.username.trim() === '' ? null : input.username.trim(),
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
}