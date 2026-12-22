/**
 * Wire regression: RemoteError.details must survive the Gateway JSON encoding,
 * or the real Web Connection client discards the actual error code and message.
 */
import { describe, expect, it, onTestFinished } from 'vitest'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { createWebConnectionRpc } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import { createVicissitudePlumeApi, messageOf, VicissitudePlumeRemoteError } from '../src/client/api.ts'
import { VicissitudePlumeService } from '../src/service.ts'
import { createHarness } from './helpers.ts'

const signal = (): AbortSignal => new AbortController().signal

describe('Remote failure JSON contract with the real Web Connection parser', () => {
  it('keeps details as an object so code and message reach the client API', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const service = new VicissitudePlumeService(h.ctx, { stateDir: h.stateDir })
    await service.store.ready
    let thrown: unknown
    try {
      await service.addRepo({ name: '   ', location: '' })
    } catch (error: unknown) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(RemoteError)
    const remote = thrown as RemoteError
    expect(remote.code).toBe('vicissitudePlume/WIKI_INVALID_INPUT')
    expect(remote.message).toBe('repository name is required')
    expect(remote.details).toEqual({})

    // Same shape the Gateway writes: JSON.stringify drops undefined details.
    const wire = JSON.stringify({
      type: 'server-response',
      rpcId: 'rpc-regression',
      result: { ok: false, error: { code: remote.code, message: remote.message, details: remote.details } },
    })
    expect(JSON.parse(wire)).toMatchObject({ result: { error: { details: {} } } })

    const rpc = createWebConnectionRpc(async (_input, init) => {
      const request = JSON.parse(String(init.body)) as { rpcId: string }
      return new Response(JSON.stringify({
        type: 'server-response',
        rpcId: request.rpcId,
        result: { ok: false, error: { code: remote.code, message: remote.message, details: remote.details } },
      }), { headers: { 'content-type': 'application/json' } })
    })
    const api = createVicissitudePlumeApi(rpc)
    let clientError: unknown
    try {
      await api.state(signal())
    } catch (error: unknown) {
      clientError = error
    }
    expect(clientError).toBeInstanceOf(VicissitudePlumeRemoteError)
    expect(clientError).toMatchObject({ code: 'vicissitudePlume/WIKI_INVALID_INPUT', message: 'repository name is required' })
    expect(messageOf(clientError)).toBe('repository name is required (vicissitudePlume/WIKI_INVALID_INPUT)')
  })

  it('wraps unexpected Host failures with object details instead of undefined', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    const service = new VicissitudePlumeService(h.ctx, { stateDir: h.stateDir })
    await service.store.ready
    let thrown: unknown
    try {
      await service.updateRepo(undefined as never)
    } catch (error: unknown) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(RemoteError)
    const remote = thrown as RemoteError
    expect(remote.code).toBe('vicissitudePlume/WIKI_INTERNAL')
    expect(remote.details).toEqual({})
  })

  it('still rejects an envelope whose details are absent, proving the old failure mode', async () => {
    const rpc = createWebConnectionRpc(async (_input, init) => {
      const request = JSON.parse(String(init.body)) as { rpcId: string }
      return new Response(JSON.stringify({
        type: 'server-response',
        rpcId: request.rpcId,
        result: { ok: false, error: { code: 'vicissitudePlume/WIKI_INVALID_INPUT', message: 'hidden' } },
      }), { headers: { 'content-type': 'application/json' } })
    })
    await expect(createVicissitudePlumeApi(rpc).state(signal())).rejects.toThrow('connection: invalid server-response failure')
  })
})
