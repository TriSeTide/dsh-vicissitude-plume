import { mkdir, mkdtemp, rm } from 'node:fs/promises'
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
import { MemoryCredentials } from './helpers.ts'
import {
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
  it('injects only the selected repository prompt, follows config and selection changes, and cleans up on dispose', async () => {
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
    // Both sessions already existed before the plugin mounted.
    const alpha = await harness.create(alphaId, { provider: 'mock', model: 'mock' }, { cwd: projectA })
    const idle = await harness.create(idleId, { provider: 'mock', model: 'mock' }, { cwd: projectB })
    const fiber = await ctx.plugin(VicissitudePlume, { stateDir: join(root, 'state') })
    const service = ctx.get('vicissitudePlume') as VicissitudePlumeService

    const assemble = async (agent: typeof alpha) => await ctx.systemPrompt.assemble(assembleContextFor(agent))
    const sectionOf = async (agent: typeof alpha) => (await assemble(agent)).sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)
    const promptTextOf = async (agent: typeof alpha): Promise<string> => (await sectionOf(agent))?.text ?? ''
    const toolNames = (agent: typeof alpha): string[] => ToolStep.capture(ctx.tools, agent).declarations.map(definition => definition.name)
    const promptA = 'PROMPT_A: use the wiki carefully.\nSecond line.'
    const promptB = 'PROMPT_B: `backticks` and {{provider}} must stay literal.'
    const promptBUpdated = 'PROMPT_B_UPDATED for every bound Session.'

    // No selected repository: no section, no Wiki tools.
    expect(await promptTextOf(alpha)).toBe('')
    expect(await promptTextOf(idle)).toBe('')
    expect(toolNames(alpha)).not.toContain('wiki_search')

    const first = await service.addRepo({ name: 'Prompt Wiki A', location: join(root, 'wiki-a') })
    const repoA = first.repos[0]!.repoId
    const second = await service.addRepo({ name: 'Prompt Wiki B', location: join(root, 'wiki-b') })
    const repoB = second.repos.find(repo => repo.name === 'Prompt Wiki B')!.repoId
    await service.setRepoPrompt({ repoId: repoA, prompt: { enabled: true, text: promptA } })
    await service.setRepoPrompt({ repoId: repoB, prompt: { enabled: true, text: promptB } })
    expect(await promptTextOf(alpha)).toBe('')

    // Selecting a repository injects its system prompt and releases the tool mask.
    await service.setSessionRepo({ sessionId: alphaId, repoId: repoA })
    const selectedAssembly = await assemble(alpha)
    expect(selectedAssembly.sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)?.text).toBe(promptA)
    expect(selectedAssembly.sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)?.interpolate).toBe(false)
    expect(toolNames(alpha)).toContain('wiki_search')
    expect(toolNames(idle)).not.toContain('wiki_search')
    expect(await promptTextOf(idle)).toBe('')
    const updates = selectedAssembly.systemUpdates(false)
    expect(updates.length).toBeGreaterThan(0)
    expect(updates[0]?.message.role).toBe('system')
    expect(JSON.stringify(updates)).toContain('PROMPT_A: use the wiki carefully.')
    expect(selectedAssembly.systemUpdates.length).toBeGreaterThan(0)
    expect(WIKI_PROMPT_REPLACEMENT_NOTICE.length).toBeGreaterThan(0)
    expect(WIKI_PROMPT_RETIREMENT_NOTICE.length).toBeGreaterThan(0)

    // Disabling removes the section; enabling with new text replaces it without interpolation.
    await service.setRepoPrompt({ repoId: repoA, prompt: { enabled: false, text: promptA } })
    expect(await promptTextOf(alpha)).toBe('')
    expect(JSON.stringify((await assemble(alpha)).systemUpdates(false))).not.toContain('PROMPT_A: use the wiki carefully.')
    const updatedText = 'PROMPT_A_UPDATED: read the new memory instructions.'
    await service.setRepoPrompt({ repoId: repoA, prompt: { enabled: true, text: updatedText } })
    expect((await sectionOf(alpha))?.text).toBe(updatedText)

    // Switching repositories swaps the prompt; the other session stays untouched.
    await service.setSessionRepo({ sessionId: alphaId, repoId: repoB })
    expect((await sectionOf(alpha))?.text).toBe(promptB)
    expect((await sectionOf(alpha))?.text).toContain('{{provider}}')
    expect(await promptTextOf(idle)).toBe('')
    expect(toolNames(alpha)).toContain('wiki_search')

    // A new Agent created after the plugin mounted registers its own scoped section on selection.
    const freshId = SessionId('prompt-fresh')
    const fresh = await harness.create(freshId, { provider: 'mock', model: 'mock' }, { cwd: projectC })
    expect(await promptTextOf(fresh)).toBe('')
    await service.setSessionRepo({ sessionId: freshId, repoId: repoB })
    await waitFor(async () => (await sectionOf(fresh))?.text === promptB)
    expect(toolNames(fresh)).toContain('wiki_search')

    // A new Session inheriting that workspace default gets the prompt at its first assembly.
    const inheritedId = SessionId('prompt-inherited')
    const inherited = await harness.create(inheritedId, { provider: 'mock', model: 'mock' }, { cwd: projectC })
    await waitFor(async () => (await sectionOf(inherited))?.text === promptB)
    expect(toolNames(inherited)).toContain('wiki_search')

    // Editing a selected repository updates every Session bound to it.
    await service.setRepoPrompt({ repoId: repoB, prompt: { enabled: true, text: promptBUpdated } })
    expect((await sectionOf(alpha))?.text).toBe(promptBUpdated)
    expect((await sectionOf(fresh))?.text).toBe(promptBUpdated)
    expect((await sectionOf(inherited))?.text).toBe(promptBUpdated)
    await service.setRepoPrompt({ repoId: repoB, prompt: { enabled: false, text: promptBUpdated } })
    expect(await promptTextOf(alpha)).toBe('')
    expect(await promptTextOf(fresh)).toBe('')
    expect(await promptTextOf(inherited)).toBe('')
    await service.setRepoPrompt({ repoId: repoB, prompt: { enabled: true, text: promptBUpdated } })

    // Switching to null withdraws the prompt and restores the Wiki tool mask.
    await service.setSessionRepo({ sessionId: alphaId, repoId: null })
    expect(await promptTextOf(alpha)).toBe('')
    expect(toolNames(alpha)).not.toContain('wiki_search')
    expect((await sectionOf(fresh))?.text).toBe(promptBUpdated)
    expect((await sectionOf(inherited))?.text).toBe(promptBUpdated)

    // Mid-step change: the current tool pin keeps the old repo; the next assembly and pin see the new selection.
    await service.setSessionRepo({ sessionId: alphaId, repoId: repoA })
    await service.gate.pinStep(alphaId, 1, 1)
    expect(await service.gate.repoForCall(alphaId, true)).toBe(repoA)
    await service.setSessionRepo({ sessionId: alphaId, repoId: repoB })
    expect(await service.gate.repoForCall(alphaId, true)).toBe(repoA)
    expect((await sectionOf(alpha))?.text).toBe(promptBUpdated)
    await service.gate.pinStep(alphaId, 1, 2)
    expect(await service.gate.repoForCall(alphaId, true)).toBe(repoB)
    expect((await sectionOf(alpha))?.text).toBe(promptBUpdated)

    // Plugin disposal removes every section registration from the live Agent scopes.
    await fiber.dispose()
    expect(await sectionOf(alpha)).toBeUndefined()
    expect(await sectionOf(fresh)).toBeUndefined()
    expect(await sectionOf(inherited)).toBeUndefined()
    const afterDispose = await assemble(alpha)
    expect(JSON.stringify(afterDispose.sections)).not.toContain(WIKI_PROMPT_SECTION_NAME)
    expect(JSON.stringify(afterDispose.systemUpdates(false))).not.toContain(promptBUpdated)
    // A Session created after disposal receives no section and no further registrations.
    const afterId = SessionId('prompt-after-dispose')
    const after = await harness.create(afterId, { provider: 'mock', model: 'mock' }, { cwd: projectC })
    expect(await sectionOf(after)).toBeUndefined()
  }, 120_000)

  it('keeps the prompt in the rebuilt system head after context compaction and tracks later prompt edits', async () => {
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
    await service.setRepoPrompt({ repoId, prompt: { enabled: true, text: prompt } })
    await service.setSessionRepo({ sessionId: agentId, repoId })
    const base = assembleContextFor(agent)
    const session = await createDetachedSession(ctx, { id: SessionId('prompt-compaction-session') })
    session.append('turn/start', { turn: 1 })
    session.append('step/start', { turn: 1, step: 1 })
    const first = await ctx.systemPrompt.assemble({ ...base, session })
    admitAssembly(session, first)
    const before = session.deriveMessages()
    expect(before[0]?.role).toBe('system')
    expect(messageText(before[0] as SystemMessage)).toContain(prompt)
    // An unchanged next assembly does not duplicate the prompt.
    expect((await ctx.systemPrompt.assemble({ ...base, session })).systemUpdates(false)).toEqual([])

    const start = session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Earlier conversation.' }], source: { kind: 'user' } }), { surfaceOp: 'append' }).seq
    const end = session.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Later conversation.' }], source: { kind: 'user' } }), { surfaceOp: 'append' }).seq
    // Build the post-compaction head from a copy carrying DSH's compaction summary marker, as the loop does.
    const candidate = await createDetachedSession(ctx, {
      id: session.id, seed: session.snapshotEvents(), header: session.header, inheritedEventCount: session.inheritedEventCount,
    })
    markCompaction(candidate, start, end)
    const candidateAssembly = await ctx.systemPrompt.assemble({ ...base, session: candidate })
    const candidateUpdates = candidateAssembly.systemUpdates(false)
    const snapshotMessage = (candidateUpdates.find(({ message }) => message.source.reset === true) ?? candidateUpdates[0])?.message
    expect(snapshotMessage).toBeDefined()
    expect(messageText(snapshotMessage!)).toContain(prompt)
    compactSession(session, start, end, snapshotMessage!)

    const after = session.deriveMessages()
    expect(after[0]?.role).toBe('system')
    expect(messageText(after[0] as SystemMessage)).toContain(prompt)
    const afterAssembly = await ctx.systemPrompt.assemble({ ...base, session })
    expect(afterAssembly.sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)?.text).toBe(prompt)
    expect(afterAssembly.systemUpdates(false)).toEqual([])

    // Later prompt edits still reach the compacted Session on its next assembly.
    const updated = 'COMPACT_PROMPT_UPDATED after compaction.'
    await service.setRepoPrompt({ repoId, prompt: { enabled: true, text: updated } })
    const changed = await ctx.systemPrompt.assemble({ ...base, session })
    expect(changed.sections.find(section => section.name === WIKI_PROMPT_SECTION_NAME)?.text).toBe(updated)
    expect(JSON.stringify(changed.systemUpdates(false))).toContain('COMPACT_PROMPT_UPDATED after compaction.')
    await fiber.dispose()
  }, 120_000)
})
