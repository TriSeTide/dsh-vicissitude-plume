import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as VicissitudePlume from '../src/index.ts'

describe('vicissitude-plume placeholder', () => {
  it('does not acquire host capabilities while mounted', () => {
    const unavailable = new Proxy({} as Context, {
      get(_target, key) {
        throw new Error(`placeholder acquired host capability: ${String(key)}`)
      },
    })
    expect(() => VicissitudePlume.apply(unavailable)).not.toThrow()
  })

  it('mounts and disposes in fresh hosts without another ElyH plugin', async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const ctx = new Context()
      try {
        await ctx.plugin(VicissitudePlume)
        expect(VicissitudePlume.name).toBe('vicissitude-plume')
      } finally {
        await ctx.fiber.dispose()
      }
    }
  })
})
