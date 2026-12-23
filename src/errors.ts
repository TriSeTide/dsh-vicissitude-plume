/**
 * Stable error codes of the Vicissitude-Plume Host.
 *
 * Every failure is a HarnessError with a machine-readable code so model tools
 * and the Web page can show the same actionable classification.
 * @module @trisetide/vicissitude-plume/errors
 */

import { HarnessError } from '@deepseek-ai/dsh-error'

/** Error code union documented by the plugin contract. */
export const WIKI_ERROR_CODES = [
  'WIKI_NO_REPO_SELECTED',
  'WIKI_REPO_UNAVAILABLE',
  'WIKI_REPO_NOT_COMPATIBLE',
  'WIKI_REPO_ALREADY_EXISTS',
  'WIKI_INVALID_INPUT',
  'WIKI_INVALID_LOCATION',
  'WIKI_CREDENTIAL_NOT_FOUND',
  'WIKI_CREDENTIAL_IN_USE',
  'WIKI_CREDENTIAL_STORE_UNAVAILABLE',
  'WIKI_CREDENTIAL_IN_URL',
  'WIKI_AUTH_FAILED',
  'WIKI_GIT_UNAVAILABLE',
  'WIKI_GIT_FAILED',
  'WIKI_STORE_UNAVAILABLE',
  'WIKI_STORE_CORRUPT',
  'WIKI_PAGE_NOT_FOUND',
  'WIKI_PAGE_ARCHIVED',
  'WIKI_PAGE_EXISTS',
  'WIKI_VERSION_CONFLICT',
  'WIKI_WORKTREE_DIRTY',
  'WIKI_RECOVERY_CONFLICT',
  'WIKI_REF_CONFLICT',
  'WIKI_IDEMPOTENCY_MISMATCH',
  'WIKI_INVALID_OPERATION',
  'WIKI_INVALID_LINK',
  'WIKI_ALIAS_CONFLICT',
  'WIKI_SOURCE_UNAVAILABLE',
  'WIKI_REVISION_NOT_FOUND',
  'WIKI_INDEX_DEGRADED',
  'WIKI_REMOTE_DIVERGED',
  'WIKI_BRANCH_MISMATCH',
  'WIKI_BRANCH_NOT_FOUND',
  'WIKI_BRANCH_EXISTS',
  'WIKI_BRANCH_REQUIRED',
  'WIKI_ACTOR_REQUIRED',
  'WIKI_BUSY',
] as const

export type WikiErrorCode = (typeof WIKI_ERROR_CODES)[number]

/** One structured plugin failure. */
export class WikiError extends HarnessError {
  /** Machine-readable details (for example `availableBranches` on branch errors). */
  readonly details: Readonly<Record<string, unknown>>

  constructor(code: WikiErrorCode, message: string, options?: ErrorOptions & { readonly details?: Readonly<Record<string, unknown>> }) {
    super(message, code, options)
    this.name = 'WikiError'
    this.details = options?.details ?? {}
  }
}

/** Read a stable code from any thrown value. */
export function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && code !== '') return code
  }
  return 'WIKI_INTERNAL'
}

/** Read a message from any thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Convert unknown failures into the structured error shape used by RPC. */
export function toErrorPayload(error: unknown): { code: string; message: string } {
  return { code: errorCode(error), message: errorMessage(error) }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'vicissitudePlume/WIKI_NO_REPO_SELECTED': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_REPO_UNAVAILABLE': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_REPO_NOT_COMPATIBLE': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_REPO_ALREADY_EXISTS': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_INVALID_INPUT': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_INVALID_LOCATION': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_CREDENTIAL_NOT_FOUND': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_CREDENTIAL_IN_USE': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_CREDENTIAL_STORE_UNAVAILABLE': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_CREDENTIAL_IN_URL': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_AUTH_FAILED': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_GIT_UNAVAILABLE': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_GIT_FAILED': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_STORE_UNAVAILABLE': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_STORE_CORRUPT': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_PAGE_NOT_FOUND': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_PAGE_ARCHIVED': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_PAGE_EXISTS': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_VERSION_CONFLICT': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_WORKTREE_DIRTY': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_RECOVERY_CONFLICT': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_REF_CONFLICT': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_IDEMPOTENCY_MISMATCH': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_INVALID_OPERATION': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_INVALID_LINK': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_ALIAS_CONFLICT': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_SOURCE_UNAVAILABLE': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_REVISION_NOT_FOUND': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_INDEX_DEGRADED': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_REMOTE_DIVERGED': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_BRANCH_MISMATCH': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_BRANCH_NOT_FOUND': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_BRANCH_EXISTS': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_BRANCH_REQUIRED': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_ACTOR_REQUIRED': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_BUSY': Readonly<Record<string, unknown>>
    'vicissitudePlume/WIKI_INTERNAL': Readonly<Record<string, unknown>>
  }
}
