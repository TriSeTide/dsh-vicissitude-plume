/**
 * Markdown page vocabulary: frontmatter subset, pageId identity, wiki links,
 * safe wiki path validation, and the llm-wiki.json format marker.
 * @module @trisetide/vicissitude-plume/wiki/pages
 */

import { randomUUID } from 'node:crypto'

export type PageStatus = 'active' | 'archived'

export interface PageMeta {
  readonly pageId: string
  readonly title: string
  readonly kind?: string
  readonly aliases: readonly string[]
  readonly status: PageStatus
  readonly sources: readonly string[]
}

export interface WikiPage {
  readonly path: string
  readonly blob: string
  readonly meta: PageMeta
  readonly body: string
}

export interface WikiLink {
  readonly pageId: string
  readonly label: string
  readonly start: number
  readonly end: number
  readonly raw: string
}

export interface LinkParseResult {
  readonly links: readonly WikiLink[]
  readonly invalid: readonly string[]
}

/** Generate one stable page identity. */
export function newPageId(): string {
  return `pg_${randomUUID().replace(/-/g, '')}`
}

/** Validate the tracked Wiki format marker at the repository root. */
export function parseWikiFormat(text: string): { ok: true } | { ok: false; error: string } {
  let value: unknown
  try {
    value = JSON.parse(text) as unknown
  } catch {
    return { ok: false, error: 'llm-wiki.json is not valid JSON' }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, error: 'llm-wiki.json must be an object' }
  }
  const record = value as Record<string, unknown>
  if (record['format'] !== 'llm-wiki') {
    return { ok: false, error: 'llm-wiki.json format must be "llm-wiki"' }
  }
  if (record['version'] !== 1) {
    return { ok: false, error: `unsupported llm-wiki.json version: ${String(record['version'])}` }
  }
  return { ok: true }
}

export const WIKI_FORMAT_JSON = '{\n  "format": "llm-wiki",\n  "version": 1\n}\n'

const SEGMENT = /^[^/\\]+$/

/** Normalize and validate a page path under wiki/. */
export function normalizeWikiPath(input: string): { ok: true; path: string } | { ok: false; error: string } {
  const raw = input.trim().replace(/\\/g, '/')
  if (raw === '') return { ok: false, error: 'path is required' }
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return { ok: false, error: 'path must be relative' }
  const segments = raw.split('/')
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..' || !SEGMENT.test(segment)) {
      return { ok: false, error: `invalid path segment: ${segment}` }
    }
  }
  if (segments[0] !== 'wiki' || segments.length < 2) return { ok: false, error: 'path must live under wiki/' }
  if (!raw.endsWith('.md')) return { ok: false, error: 'path must end with .md' }
  if (raw.length > 240) return { ok: false, error: 'path is too long' }
  return { ok: true, path: raw }
}

/** Normalize a path relative to the repository root (sources and raw references). */
export function normalizeRepoPath(input: string): { ok: true; path: string } | { ok: false; error: string } {
  const raw = input.trim().replace(/\\/g, '/')
  if (raw === '' || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return { ok: false, error: 'path must be relative' }
  for (const segment of raw.split('/')) {
    if (segment === '' || segment === '.' || segment === '..' || !SEGMENT.test(segment)) {
      return { ok: false, error: `invalid path segment: ${segment}` }
    }
  }
  return { ok: true, path: raw }
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.startsWith('"')) {
    try { return JSON.parse(trimmed) as string } catch { return trimmed.slice(1, -1) }
  }
  if (trimmed.startsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'")
  }
  return trimmed
}

function parseList(value: string): string[] {
  const trimmed = value.trim()
  if (trimmed === '' || trimmed === '[]') return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string')
    } catch {
      if (trimmed.endsWith(']')) {
        return trimmed.slice(1, -1).split(',').map(part => unquote(part)).filter(part => part !== '')
      }
    }
  }
  return [unquote(trimmed)].filter(item => item !== '')
}

/** Split one Markdown document into its YAML-subset frontmatter and body. */
export function splitFrontmatter(content: string): { fields: Record<string, unknown>; body: string } | undefined {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) return undefined
  const end = text.indexOf('\n---\n', 4)
  let fieldsEnd: number
  let bodyStart: number
  if (end !== -1) {
    fieldsEnd = end + 1
    bodyStart = end + 5
  } else if (text.endsWith('\n---')) {
    fieldsEnd = text.length - 4
    bodyStart = text.length
  } else {
    return undefined
  }
  const fieldLines = text.slice(4, fieldsEnd).split('\n')
  const fields: Record<string, unknown> = {}
  let index = 0
  while (index < fieldLines.length) {
    const line = fieldLines[index] ?? ''
    index += 1
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const key = line.slice(0, colon).trim()
    const valueText = line.slice(colon + 1).trim()
    if (valueText === '') {
      const list: string[] = []
      while (index < fieldLines.length) {
        const candidate = fieldLines[index] ?? ''
        const match = /^\s*-\s*(.*)$/.exec(candidate)
        if (match === null) break
        list.push(unquote(match[1] ?? ''))
        index += 1
      }
      fields[key] = valueText === '' && list.length > 0 ? list : list
    } else if (valueText.startsWith('[')) {
      fields[key] = parseList(valueText)
    } else {
      fields[key] = unquote(valueText)
    }
  }
  return { fields, body: text.slice(bodyStart) }
}

/** Parse one page file into metadata and body, or explain why it is invalid. */
export function parsePage(content: string, path: string, blob: string): { ok: true; page: WikiPage } | { ok: false; error: string } {
  const split = splitFrontmatter(content)
  if (split === undefined) return { ok: false, error: `${path}: missing YAML frontmatter` }
  const fields = split.fields
  const pageId = fields['pageId']
  if (typeof pageId !== 'string' || pageId.trim() === '') return { ok: false, error: `${path}: pageId is required` }
  const title = fields['title']
  if (typeof title !== 'string' || title.trim() === '') return { ok: false, error: `${path}: title is required` }
  const rawStatus = fields['status'] ?? 'active'
  if (rawStatus !== 'active' && rawStatus !== 'archived') return { ok: false, error: `${path}: status must be active or archived` }
  const kindValue = fields['kind']
  const kind = typeof kindValue === 'string' && kindValue !== '' ? kindValue : undefined
  const toList = (value: unknown): string[] => {
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
    if (typeof value === 'string' && value !== '') return [value]
    return []
  }
  const aliases = toList(fields['aliases'])
  const sources = toList(fields['sources'])
  const page: WikiPage = {
    path,
    blob,
    meta: { pageId, title, ...(kind === undefined ? {} : { kind }), aliases, status: rawStatus, sources },
    body: split.body,
  }
  return { ok: true, page }
}

/** Serialize metadata and body into the canonical frontmatter representation. */
export function serializePage(meta: PageMeta, body: string): string {
  const lines = ['---', `pageId: ${JSON.stringify(meta.pageId)}`, `title: ${JSON.stringify(meta.title)}`]
  if (meta.kind !== undefined) lines.push(`kind: ${JSON.stringify(meta.kind)}`)
  lines.push(`aliases: ${JSON.stringify(meta.aliases)}`)
  lines.push(`status: ${JSON.stringify(meta.status)}`)
  lines.push(`sources: ${JSON.stringify(meta.sources)}`)
  lines.push('---')
  return `${lines.join('\n')}\n${body}`
}

/** Parse all [[pageId|label]] links and report malformed wiki links. */
export function parseLinks(body: string): LinkParseResult {
  const links: WikiLink[] = []
  const invalid: string[] = []
  const pattern = /\[\[([^\[\]]*?)\]\]/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(body)) !== null) {
    const inner = match[1] ?? ''
    const separator = inner.indexOf('|')
    if (separator <= 0) {
      invalid.push(match[0])
      continue
    }
    const pageId = inner.slice(0, separator).trim()
    const label = inner.slice(separator + 1).trim()
    if (pageId === '' || label === '' || pageId.includes('|') || label.includes('|')) {
      invalid.push(match[0])
      continue
    }
    links.push({ pageId, label, start: match.index, end: match.index + match[0].length, raw: match[0] })
  }
  // Any remaining doubled brackets that are not a complete link also count.
  const stripped = body.replace(pattern, '')
  if (stripped.includes('[[')) invalid.push('unterminated the following wiki link')
  return { links, invalid }
}

/** Compact visible summary of a Markdown body (no parsing dependencies). */
export function excerptBody(body: string, query: string, length = 180): string {
  const plain = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  let start = 0
  if (query !== '') {
    const needle = query.toLowerCase()
    const found = plain.toLowerCase().indexOf(needle)
    if (found > 0) start = Math.max(0, found - Math.floor(length / 3))
  }
  const slice = plain.slice(start, start + length)
  return `${start > 0 ? '…' : ''}${slice}${start + length < plain.length ? '…' : ''}`
}