import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { assembleContextFor } from '@deepseek-ai/dsh-agent'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session-store'
import { createSystemMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SystemMessage } from '@deepseek-ai/dsh-llm'
import type { PromptAssembly } from '@deepseek-ai/dsh-system-prompt'
import { CompactionId } from '@deepseek-ai/dsh-compaction'
import { ToolStep } from '@deepseek-ai/dsh-tools/pipeline'
import { createDetachedSession, mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as VicissitudePlume from '../src/index.ts'
import type { VicissitudePlumeService } from '../src/service.ts'
import { DEFAULT_WIKI_MEMORY_PROMPT } from '../src/prompt.ts'
import { WIKI_TOOL_NAMES } from '../src/types.ts'
import { MemoryCredentials } from './helpers.ts'
import {
  WIKI_OVERVIEW_REPLACEMENT_NOTICE, WIKI_OVERVIEW_RETIREMENT_NOTICE, WIKI_OVERVIEW_SECTION_NAME,
  WIKI_PROMPT_REPLACEMENT_NOTICE, WIKI_PROMPT_RETIREMENT_NOTICE, WIKI_PROMPT_SECTION_NAME,
} from '../src/session/prompt-injection.ts'

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 4000): Promise<void> {
  const started = Date.now()
  while (!(await check())) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out')
    await new Promise<void>(resolve => { setTimeout(resolve, 10) })
  }
}

function messageText(message: SystemMessage): string {
  return message.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n\n')
}

function admitAssembly(session: Session, assembly: PromptAssembly): void {
  for (const { message, intent } of assembly.systemUpdates(false)) {
    session.append('system/message', { turn: 1, step: 1, message }, intent)
  }
}

function markCompaction(session: Session, start = session.surface.nodes[0] ?? SessionSeq(0), end = start): void {
  session.append('compaction/summary', {
    compactionId: CompactionId('compact'), summary: [], shadowedRange: { start, end },
    shadowedSeqs: [], shadowedTokenCount: 0, provider: 'mock', model: 'mock',
  })
}

function rebuildSystemHead(session: Session, message: SystemMessage): void {
  const [head, ...tail] = session.surface.nodes
  for (const seq of tail) {
    if (session.eventAt(seq)!.type !== 'system/message') continue
    const empty: SystemMessage = { ...createSystemMessage(''), content: [], source: { kind: 'system-prompt', sections: [] } }
    session.append('system/message', { turn: 1, step: 1, message: empty }, {
      surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq],
    })
  }
  session.append('system/message', { turn: 1, step: 1, message }, {
    surfaceOp: { op: 'replace', startSeq: head!, endSeq: head! }, sourceEventSeqs: [head!],
  })
}

function compactSession(session: Session, start: SessionSeq, end: SessionSeq, snapshot: SystemMessage): void {
  markCompaction(session, start, end)
  session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Summary.' }], source: { kind: 'user' } }), {
    surfaceOp: { op: 'replace', startSeq: start, endSeq: end },
    sourceEventSeqs: session.surface.nodes.slice(session.surface.nodes.indexOf(start), session.surface.nodes.indexOf(end) + 1),
  })
  rebuildSystemHead(session, snapshot)
}

describe('real DSH systemPrompt injection per Agent', () => {
  it('injects memory prompt and Git overview independently, follows session switches and selection, and cleans up on dispose', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vp-prompt-inject-'))
    const projectA = join(root, 'project-a')
    const projectB = join(root, 'project-b')
    const projectC = join(root, 'project-c')
    await Promise.all([mkdir(projectA, { recursive: true }), mkdir(projectB, { recursive: true }), mkdir(projectC, { recursive: true })])
    const ctx = new Context()
    onTestFinished(async () => {
      await ctx.fiber.dispose().catch(() => undefined)
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    })
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
    ctx.reflect.provide('credentials', new MemoryCredentials())
    const harness = await mountAgentLoopTestHarness(ctx)
    const alphaId = SessionId('prompt-alpha')
    const idleId = SessionId('prompt-idle')
    const alpha = await harness.create(alphaId, { provider: 'mock', model: 'mock' }, { cwd: projectA })
    const idle = await harness.create(idleId, { provider: 'mock', model: 'mock' }, { cwd: projectB })
    const fiber = await ctx.plugin(VicissitudePlume, { stateDir: join(root, 'state') })
    const service = ctx.get('vicissitudePlume') as VicissitudePlumeService
    const signal = new AbortController().signal

    const assemble = async (agent: typeof alpha) => await ctx.systemPrompt.assemble(assembleContextFor(agent))
    const sectionOf = async (agent: typeof alpha, name: string) => (await assemble(agent)).sections.find(section => section.name === name)
    const memoryText = async (agent: typeof alpha): Promise<string> => (await sectionOf(agent, WIKI_PROMPT_SECTION_NAME))?.text ?? ''
    const overviewText = async (agent: typeof alpha): Promise<string> => (await sectionOf(agent, WIKI_OVERVIEW_SECTION_NAME))?.text ?? ''
    const toolNames = (agent: typeof alpha): string[] => ToolStep.capture(ctx.tools, agent).declarations.map(definition => definition.name)
    const promptA = 'PROMPT_A: use the wiki carefully.\nSecond line.'
    const promptB = 'PROMPT_B: `backticks` and {{provider}} must stay literal.'
    const overviewA = '# Overview\n\nShort index for project A.'
    const longOverview = '# Long Overview\n\n' + 'x'.repeat(25000) + '\nEND_MARKER'

    // No selected repository: neither section has text and no Wiki tools are visible.
    expect(await memoryText(alpha)).toBe('')
    expect(await overviewText(alpha)).toBe('')
    expect(toolNames(alpha)).not.toContain('wiki_search')
    expect((await service.getSessionRepo(alphaId))).toMatchObject({ injectMemoryPrompt: true, injectOverview: true, repoId: null })

    const first = await service.addRepo({ name: 'Prompt Wiki A', location: join(root, 'wiki-a') })
    const repoA = first.repos[0]!.repoId
    const second = await service.addRepo({ name: 'Prompt Wiki B', location: join(root, 'wiki-b') })
    const repoB = second.repos.find(repo => repo.name === 'Prompt Wiki B')!.repoId
    await service.setRepoPrompt({ repoId: repoA, prompt: { text: promptA } })
    await service.setRepoPrompt({ repoId: repoB, prompt: { text: promptB } })
    expect(await memoryText(alpha)).toBe('')

    // Selecting a repository injects its memory prompt and releases the tool mask; the overview is missing so its section is empty.
    await service.setSessionRepo({ sessionId: alphaId, repoId: repoA })
    expect(await memoryText(alpha)).toBe(promptA)
    expect(await overviewText(alpha)).toBe('')
    expect(toolNames(alpha)).toContain('wiki_search')
    expect(toolNames(idle)).not.toContain('wiki_search')
    expect(await memoryText(idle)).toBe('')
    const selectedAssembly = await assemble(alpha)
    expect(selectedAssembly.sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)?.interpolate).toBe(false)
    expect(selectedAssembly.sections.find(section => section.name === WIKI_OVERVIEW_SECTION_NAME)?.interpolate).toBe(false)
    expect(selectedAssembly.sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)!.order)
      .toBeLessThan(selectedAssembly.sections.find(section => section.name === WIKI_OVERVIEW_SECTION_NAME)!.order)
    expect(JSON.stringify(selectedAssembly.systemUpdates(false))).toContain('PROMPT_A: use the wiki carefully.')
    expect(JSON.stringify(selectedAssembly.systemUpdates(false))).not.toContain('Short index for project A.')
    expect(WIKI_PROMPT_REPLACEMENT_NOTICE.length).toBeGreaterThan(0)
    expect(WIKI_PROMPT_RETIREMENT_NOTICE.length).toBeGreaterThan(0)
    expect(WIKI_OVERVIEW_REPLACEMENT_NOTICE.length).toBeGreaterThan(0)
    expect(WIKI_OVERVIEW_RETIREMENT_NOTICE.length).toBeGreaterThan(0)

    // A successful wiki_commit creates wiki/overview.md in Git; its body is injected untruncated without any size limit.
    const createdOverview = await service.toolCommit(alphaId, false, {
      idempotencyKey: 'overview-a-create',
      operations: [{ op: 'create', title: 'Overview', path: 'wiki/overview.md', body: overviewA }],
    }, signal)
    const pageId = createdOverview.pages[0]!.pageId
    let revision = createdOverview.pages[0]!.revision
    expect(await overviewText(alpha)).toBe(overviewA)
    expect(await memoryText(alpha)).toBe(promptA)
    expect(JSON.stringify((await assemble(alpha)).systemUpdates(false))).toContain('Short index for project A.')

    const longCommit = await service.toolCommit(alphaId, false, {
      idempotencyKey: 'overview-a-long',
      operations: [{ op: 'revise', pageId, baseRevision: revision, body: longOverview }],
    }, signal)
    revision = longCommit.pages[0]!.revision
    expect(await overviewText(alpha)).toBe(longOverview)
    expect((await overviewText(alpha)).length).toBeGreaterThan(20000)

    const archived = await service.toolCommit(alphaId, false, {
      idempotencyKey: 'overview-a-archive',
      operations: [{ op: 'archive', pageId, baseRevision: revision }],
    }, signal)
    revision = archived.pages[0]!.revision
    expect(await overviewText(alpha)).toBe('')
    expect(await memoryText(alpha)).toBe(promptA)

    const restored = await service.toolCommit(alphaId, false, {
      idempotencyKey: 'overview-a-restore',
      operations: [{ op: 'restore', pageId, baseRevision: revision }],
    }, signal)
    revision = restored.pages[0]!.revision
    expect(await overviewText(alpha)).toBe(longOverview)

    const emptied = await service.toolCommit(alphaId, false, {
      idempotencyKey: 'overview-a-empty',
      operations: [{ op: 'revise', pageId, baseRevision: revision, body: '  \n  ' }],
    }, signal)
    revision = emptied.pages[0]!.revision
    expect(await overviewText(alpha)).toBe('')

    const backToShort = await service.toolCommit(alphaId, false, {
      idempotencyKey: 'overview-a-short',
      operations: [{ op: 'revise', pageId, baseRevision: revision, body: overviewA }],
    }, signal)
    revision = backToShort.pages[0]!.revision
    expect(await overviewText(alpha)).toBe(overviewA)

    // The two session switches are independent and persist in the Session binding.
    const memoryOff = await service.setSessionInjection({ sessionId: alphaId, injectMemoryPrompt: false })
    expect(memoryOff).toMatchObject({ repoId: repoA, injectMemoryPrompt: false, injectOverview: true })
    expect(await memoryText(alpha)).toBe('')
    expect(await overviewText(alpha)).toBe(overviewA)
    expect(toolNames(alpha)).toContain('wiki_search')
    const bothOff = await service.setSessionInjection({ sessionId: alphaId, injectOverview: false })
    expect(bothOff).toMatchObject({ injectMemoryPrompt: false, injectOverview: false })
    expect(await memoryText(alpha)).toBe('')
    expect(await overviewText(alpha)).toBe('')
    const overviewOnly = await service.setSessionInjection({ sessionId: alphaId, injectMemoryPrompt: false, injectOverview: true })
    expect(overviewOnly).toMatchObject({ injectMemoryPrompt: false, injectOverview: true })
    expect(await memoryText(alpha)).toBe('')
    expect(await overviewText(alpha)).toBe(overviewA)
    const memoryOnly = await service.setSessionInjection({ sessionId: alphaId, injectMemoryPrompt: true, injectOverview: false })
    expect(memoryOnly).toMatchObject({ injectMemoryPrompt: true, injectOverview: false })
    expect(await memoryText(alpha)).toBe(promptA)
    expect(await overviewText(alpha)).toBe('')
    await expect(service.setSessionInjection({ sessionId: alphaId, injectMemoryPrompt: 'no' as never }))
      .rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_INVALID_INPUT' })
    expect((await service.getSessionRepo(alphaId))).toMatchObject({ injectMemoryPrompt: true, injectOverview: false })

    // Switching repositories preserves the Session's switches and reads the other repository's prompt/overview.
    await service.setSessionRepo({ sessionId: alphaId, repoId: repoB })
    expect(await memoryText(alpha)).toBe(promptB)
    expect(await overviewText(alpha)).toBe('')
    expect((await service.getSessionRepo(alphaId))).toMatchObject({ repoId: repoB, injectMemoryPrompt: true, injectOverview: false })
    const switched = await service.setSessionInjection({ sessionId: alphaId, injectMemoryPrompt: false, injectOverview: true })
    expect(switched).toMatchObject({ repoId: repoB, injectMemoryPrompt: false, injectOverview: true })
    expect(await memoryText(alpha)).toBe('')
    expect(await overviewText(alpha)).toBe('')
    await service.setSessionRepo({ sessionId: alphaId, repoId: repoA })
    expect(await memoryText(alpha)).toBe('')
    expect(await overviewText(alpha)).toBe(overviewA)
    await service.setSessionInjection({ sessionId: alphaId, injectMemoryPrompt: true, injectOverview: true })

    // A new Session inheriting the workspace default repo starts with both switches true even when alpha turned them off.
    await service.setSessionInjection({ sessionId: alphaId, injectMemoryPrompt: false, injectOverview: false })
    const inheritedId = SessionId('prompt-inherited')
    const inherited = await harness.create(inheritedId, { provider: 'mock', model: 'mock' }, { cwd: projectA })
    await waitFor(async () => (await memoryText(inherited)) === promptA && (await overviewText(inherited)) === overviewA)
    expect(await memoryText(alpha)).toBe('')
    expect(await overviewText(alpha)).toBe('')
    expect(await service.getSessionRepo(inheritedId)).toMatchObject({ repoId: repoA, injectMemoryPrompt: true, injectOverview: true })
    expect(toolNames(inherited)).toContain('wiki_search')

    // Switching to no repository hides both sections and the tools regardless of stored switch values.
    await service.setSessionInjection({ sessionId: alphaId, injectMemoryPrompt: true, injectOverview: true })
    await service.setSessionRepo({ sessionId: alphaId, repoId: null })
    expect(await memoryText(alpha)).toBe('')
    expect(await overviewText(alpha)).toBe('')
    expect(toolNames(alpha)).not.toContain('wiki_search')
    expect(await service.getSessionRepo(alphaId)).toMatchObject({ repoId: null, injectMemoryPrompt: true, injectOverview: true })
    expect(await memoryText(inherited)).toBe(promptA)
    expect(await overviewText(inherited)).toBe(overviewA)

    // Mid-step change: the current tool pin keeps the old repo; the next assembly and pin see the new selection.
    await service.setSessionRepo({ sessionId: alphaId, repoId: repoA })
    await service.gate.pinStep(alphaId, 1, 1)
    expect(await service.gate.repoForCall(alphaId, true)).toBe(repoA)
    await service.setSessionRepo({ sessionId: alphaId, repoId: repoB })
    expect(await service.gate.repoForCall(alphaId, true)).toBe(repoA)
    expect(await memoryText(alpha)).toBe(promptB)
    await service.gate.pinStep(alphaId, 1, 2)
    expect(await service.gate.repoForCall(alphaId, true)).toBe(repoB)
    expect(await memoryText(alpha)).toBe(promptB)

    // Plugin disposal removes both section registrations from every live Agent scope.
    await fiber.dispose()
    expect(await sectionOf(alpha, WIKI_PROMPT_SECTION_NAME)).toBeUndefined()
    expect(await sectionOf(alpha, WIKI_OVERVIEW_SECTION_NAME)).toBeUndefined()
    expect(await sectionOf(inherited, WIKI_PROMPT_SECTION_NAME)).toBeUndefined()
    expect(await sectionOf(inherited, WIKI_OVERVIEW_SECTION_NAME)).toBeUndefined()
    const afterDispose = await assemble(alpha)
    expect(JSON.stringify(afterDispose.sections)).not.toContain(WIKI_PROMPT_SECTION_NAME)
    expect(JSON.stringify(afterDispose.sections)).not.toContain(WIKI_OVERVIEW_SECTION_NAME)
    const afterId = SessionId('prompt-after-dispose')
    const after = await harness.create(afterId, { provider: 'mock', model: 'mock' }, { cwd: projectC })
    expect(await sectionOf(after, WIKI_PROMPT_SECTION_NAME)).toBeUndefined()
    expect(await sectionOf(after, WIKI_OVERVIEW_SECTION_NAME)).toBeUndefined()
  }, 180_000)

  it('inherits memory prompt and overview injection through nested subagents and follows parent switches', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vp-prompt-lineage-'))
    const project = join(root, 'project')
    await mkdir(project, { recursive: true })
    const ctx = new Context()
    onTestFinished(async () => {
      await ctx.fiber.dispose().catch(() => undefined)
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    })
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
    ctx.reflect.provide('credentials', new MemoryCredentials())
    const harness = await mountAgentLoopTestHarness(ctx)
    const parentId = SessionId('prompt-lineage-root')
    const parent = await harness.create(parentId, { provider: 'mock', model: 'mock' }, { cwd: project })
    const fiber = await ctx.plugin(VicissitudePlume, { stateDir: join(root, 'state') })
    const service = ctx.get('vicissitudePlume') as VicissitudePlumeService
    const added = await service.addRepo({ name: 'Lineage Wiki', location: join(root, 'wiki') })
    const repoId = added.repos[0]!.repoId
    const prompt = 'LINEAGE_PROMPT: inherited by children.'
    const overview = '# Lineage overview\n\nShared through the session tree.'
    await service.setRepoPrompt({ repoId, prompt: { text: prompt } })
    await service.setSessionRepo({ sessionId: parentId, repoId })
    const signal = new AbortController().signal
    await service.toolCommit(parentId, false, {
      idempotencyKey: 'lineage-overview-create',
      operations: [{ op: 'create', title: 'Overview', path: 'wiki/overview.md', body: overview }],
    }, signal)
    const child = await harness.create(SessionId('prompt-lineage-child'), { provider: 'mock', model: 'mock' }, {
      cwd: project, origin: 'subagent', parentSession: parent.id,
    } as never)
    const grandchild = await harness.create(SessionId('prompt-lineage-grand'), { provider: 'mock', model: 'mock' }, {
      cwd: project, origin: 'subagent', parentSession: child.session.id,
    } as never)
    const sectionOf = async (agent: typeof parent, name: string) => (await ctx.systemPrompt.assemble(assembleContextFor(agent))).sections.find(section => section.name === name)
    const memoryText = async (agent: typeof parent): Promise<string> => (await sectionOf(agent, WIKI_PROMPT_SECTION_NAME))?.text ?? ''
    const overviewText = async (agent: typeof parent): Promise<string> => (await sectionOf(agent, WIKI_OVERVIEW_SECTION_NAME))?.text ?? ''
    const toolNames = (agent: typeof parent): string[] => ToolStep.capture(ctx.tools, agent).declarations.map(definition => definition.name)

    await waitFor(async () => (await memoryText(child)) === prompt && (await overviewText(grandchild)) === overview)
    expect(await memoryText(parent)).toBe(prompt)
    expect(await memoryText(child)).toBe(prompt)
    expect(await memoryText(grandchild)).toBe(prompt)
    expect(await overviewText(parent)).toBe(overview)
    expect(await overviewText(child)).toBe(overview)
    expect(await overviewText(grandchild)).toBe(overview)
    expect(toolNames(child)).toEqual(expect.arrayContaining([...WIKI_TOOL_NAMES]))
    expect(toolNames(grandchild)).toEqual(expect.arrayContaining([...WIKI_TOOL_NAMES]))
    expect((await service.getSessionRepo('prompt-lineage-grand')).repoId).toBe(repoId)

    await service.setSessionInjection({ sessionId: parentId, injectMemoryPrompt: false })
    expect(await memoryText(parent)).toBe('')
    expect(await memoryText(child)).toBe('')
    expect(await memoryText(grandchild)).toBe('')
    expect(await overviewText(grandchild)).toBe(overview)
    await service.setSessionInjection({ sessionId: parentId, injectOverview: false })
    expect(await overviewText(child)).toBe('')
    expect(await overviewText(grandchild)).toBe('')
    await service.setSessionInjection({ sessionId: parentId, injectMemoryPrompt: true, injectOverview: true })
    expect(await memoryText(grandchild)).toBe(prompt)
    expect(await overviewText(grandchild)).toBe(overview)

    await service.setSessionRepo({ sessionId: parentId, repoId: null })
    expect(await memoryText(child)).toBe('')
    expect(await overviewText(grandchild)).toBe('')
    expect(toolNames(child)).not.toContain('wiki_search')
    expect(toolNames(grandchild)).not.toContain('wiki_search')
    await service.setSessionRepo({ sessionId: parentId, repoId })
    expect(await memoryText(grandchild)).toBe(prompt)
    expect(toolNames(grandchild)).toEqual(expect.arrayContaining([...WIKI_TOOL_NAMES]))
    await fiber.dispose()
  }, 120_000)

  it('keeps both sections in the rebuilt system head after context compaction and tracks later prompt and overview edits', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vp-prompt-compaction-'))
    const project = join(root, 'project')
    await mkdir(project, { recursive: true })
    const ctx = new Context()
    onTestFinished(async () => {
      await ctx.fiber.dispose().catch(() => undefined)
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    })
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
    ctx.reflect.provide('credentials', new MemoryCredentials())
    const harness = await mountAgentLoopTestHarness(ctx)
    const agentId = SessionId('prompt-compaction-agent')
    const agent = await harness.create(agentId, { provider: 'mock', model: 'mock' }, { cwd: project })
    const fiber = await ctx.plugin(VicissitudePlume, { stateDir: join(root, 'state') })
    const service = ctx.get('vicissitudePlume') as VicissitudePlumeService
    const added = await service.addRepo({ name: 'Compaction Wiki', location: join(root, 'wiki') })
    const repoId = added.repos[0]!.repoId
    const prompt = 'COMPACT_PROMPT: this Wiki memory guidance must survive compaction.'
    const overview = 'COMPACT_OVERVIEW: this short index must survive compaction.'
    await service.setRepoPrompt({ repoId, prompt: { text: prompt } })
    await service.setSessionRepo({ sessionId: agentId, repoId })
    const signal = new AbortController().signal
    const created = await service.toolCommit(agentId, false, {
      idempotencyKey: 'compact-overview-create',
      operations: [{ op: 'create', title: 'Overview', path: 'wiki/overview.md', body: overview }],
    }, signal)
    const pageId = created.pages[0]!.pageId
    let revision = created.pages[0]!.revision
    const base = assembleContextFor(agent)
    const session = await createDetachedSession(ctx, { id: SessionId('prompt-compaction-session') })
    session.append('turn/start', { turn: 1 })
    session.append('step/start', { turn: 1, step: 1 })
    const first = await ctx.systemPrompt.assemble({ ...base, session })
    admitAssembly(session, first)
    const before = session.deriveMessages()
    expect(before[0]?.role).toBe('system')
    expect(messageText(before[0] as SystemMessage)).toContain(prompt)
    expect(messageText(before[0] as SystemMessage)).toContain(overview)
    // An unchanged next assembly does not duplicate either section.
    expect((await ctx.systemPrompt.assemble({ ...base, session })).systemUpdates(false)).toEqual([])

    const start = session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Earlier conversation.' }], source: { kind: 'user' } }), { surfaceOp: 'append' }).seq
    const end = session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Later conversation.' }], source: { kind: 'user' } }), { surfaceOp: 'append' }).seq
    const candidate = await createDetachedSession(ctx, {
      id: session.id, seed: session.snapshotEvents(), header: session.header, inheritedEventCount: session.inheritedEventCount,
    })
    markCompaction(candidate, start, end)
    const candidateAssembly = await ctx.systemPrompt.assemble({ ...base, session: candidate })
    const candidateUpdates = candidateAssembly.systemUpdates(false)
    const snapshotMessage = (candidateUpdates.find(({ message }) => message.source.reset === true) ?? candidateUpdates[0])?.message
    expect(snapshotMessage).toBeDefined()
    expect(messageText(snapshotMessage!)).toContain(prompt)
    expect(messageText(snapshotMessage!)).toContain(overview)
    compactSession(session, start, end, snapshotMessage!)

    const after = session.deriveMessages()
    expect(after[0]?.role).toBe('system')
    expect(messageText(after[0] as SystemMessage)).toContain(prompt)
    expect(messageText(after[0] as SystemMessage)).toContain(overview)
    const afterAssembly = await ctx.systemPrompt.assemble({ ...base, session })
    expect(afterAssembly.sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)?.text).toBe(prompt)
    expect(afterAssembly.sections.find(section => section.name === WIKI_OVERVIEW_SECTION_NAME)?.text).toBe(overview)
    expect(afterAssembly.systemUpdates(false)).toEqual([])

    // Later prompt edits and overview commits still reach the compacted Session on its next assembly.
    const updatedPrompt = 'COMPACT_PROMPT_UPDATED after compaction.'
    const updatedOverview = 'COMPACT_OVERVIEW_UPDATED after compaction.'
    await service.setRepoPrompt({ repoId, prompt: { text: updatedPrompt } })
    const revised = await service.toolCommit(agentId, false, {
      idempotencyKey: 'compact-overview-revise',
      operations: [{ op: 'revise', pageId, baseRevision: revision, body: updatedOverview }],
    }, signal)
    revision = revised.pages[0]!.revision
    expect(revision.length).toBeGreaterThan(0)
    const changed = await ctx.systemPrompt.assemble({ ...base, session })
    expect(changed.sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)?.text).toBe(updatedPrompt)
    expect(changed.sections.find(section => section.name === WIKI_OVERVIEW_SECTION_NAME)?.text).toBe(updatedOverview)
    const changedText = JSON.stringify(changed.systemUpdates(false))
    expect(changedText).toContain('COMPACT_PROMPT_UPDATED after compaction.')
    expect(changedText).toContain('COMPACT_OVERVIEW_UPDATED after compaction.')
    await fiber.dispose()
  }, 120_000)

  it('reads the overview from the default-branch HEAD and refreshes when the repository default branch changes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vp-overview-branch-'))
    const project = join(root, 'project')
    await mkdir(project, { recursive: true })
    const ctx = new Context()
    onTestFinished(async () => {
      await ctx.fiber.dispose().catch(() => undefined)
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    })
    await mountAgentLoopTestDependencies(ctx, { systemPrompt: { personaPrefix: '', personaSuffix: '' } })
    ctx.reflect.provide('credentials', new MemoryCredentials())
    const harness = await mountAgentLoopTestHarness(ctx)
    const agentId = SessionId('overview-branch-agent')
    const agent = await harness.create(agentId, { provider: 'mock', model: 'mock' }, { cwd: project })
    const fiber = await ctx.plugin(VicissitudePlume, { stateDir: join(root, 'state') })
    const service = ctx.get('vicissitudePlume') as VicissitudePlumeService
    const added = await service.addRepo({ name: 'Branch Overview Wiki', location: join(root, 'wiki'), branch: 'feature' })
    const repoId = added.repos[0]!.repoId
    expect(added.repos[0]!.branch).toBe('feature')
    await service.setSessionRepo({ sessionId: agentId, repoId })
    const assemble = async () => await ctx.systemPrompt.assemble(assembleContextFor(agent))
    const overviewText = async (): Promise<string> => (await assemble()).sections.find(section => section.name === WIKI_OVERVIEW_SECTION_NAME)?.text ?? ''
    const memoryText = async (): Promise<string> => (await assemble()).sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)?.text ?? ''
    const signal = new AbortController().signal
    const featureOverview = '# Feature overview\n\nCommitted on the feature default branch.'
    const committed = await service.toolCommit(agentId, false, {
      idempotencyKey: 'branch-overview-create',
      operations: [{ op: 'create', title: 'Overview', path: 'wiki/overview.md', body: featureOverview }],
    }, signal)
    expect(committed.branch).toBe('feature')
    expect(await overviewText()).toBe(featureOverview)
    expect(await memoryText()).toBe(DEFAULT_WIKI_MEMORY_PROMPT)

    // A dirty worktree edit is ignored: refreshes read the committed default-branch HEAD blob.
    await writeFile(join(root, 'wiki', 'wiki', 'overview.md'), 'DIRTY WORKTREE EDIT MUST NOT BE INJECTED', 'utf8')
    await service.setSessionInjection({ sessionId: agentId, injectOverview: false })
    expect(await overviewText()).toBe('')
    await service.setSessionInjection({ sessionId: agentId, injectOverview: true })
    expect(await overviewText()).toBe(featureOverview)

    // Changing the configured default branch refreshes the overview; a missing branch yields no section text.
    await service.updateRepo({ repoId, patch: { branch: 'main' } })
    expect(await overviewText()).toBe('')
    expect(await memoryText().then(text => text.startsWith('## Wiki 长期记忆'))).toBe(true)
    await service.updateRepo({ repoId, patch: { branch: 'feature' } })
    expect(await overviewText()).toBe(featureOverview)
    await fiber.dispose()
    expect((await assemble()).sections.some(section => section.name === WIKI_OVERVIEW_SECTION_NAME)).toBe(false)
  }, 120_000)
})
