/**
 * Host system Git sign-in: isolated GIT_CONFIG_GLOBAL plus a fake
 * credential.helper, never touching the machine's real credential store.
 */
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createHarness } from './helpers.ts'
import { VicissitudePlumeService } from '../src/service.ts'
import { StateStore } from '../src/state.ts'
import { normalizeCredentialHost } from '../src/repo/host.ts'

interface FakeLoginFixture {
  readonly dir: string
  readonly captureFile: string
  readonly envFile: string
  readonly modeFile: string
}

async function withFakeGitLogin<T>(mode: string, task: (fixture: FakeLoginFixture) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'vp-git-login-'))
  const captureFile = join(dir, 'helper-input.txt')
  const envFile = join(dir, 'helper-env.json')
  const modeFile = join(dir, 'helper-mode.txt')
  const helperFile = join(dir, 'credential-helper.cjs')
  const configFile = join(dir, 'gitconfig')
  const askpassFile = join(dir, 'askpass.cjs')
  await writeFile(modeFile, mode, 'utf8')
  await writeFile(helperFile, [
    "const fs = require('node:fs')",
    "let input = ''",
    "process.stdin.setEncoding('utf8')",
    "process.stdin.on('data', chunk => { input += chunk })",
    "process.stdin.on('end', () => {",
    '  fs.writeFileSync(' + JSON.stringify(captureFile) + ", input, 'utf8')",
    '  fs.writeFileSync(' + JSON.stringify(envFile) + ", JSON.stringify({",
    '    terminalPrompt: process.env.GIT_TERMINAL_PROMPT,',
    '    gcmInteractive: process.env.GCM_INTERACTIVE,',
    "    hasVicissitudeSecret: Object.hasOwn(process.env, 'VICISSITUDE_GIT_SECRET'),",
    '  }), ' + "'utf8')",
    '  const modeFile = ' + JSON.stringify(modeFile),
    "  const current = fs.existsSync(modeFile) ? fs.readFileSync(modeFile, 'utf8').trim() : 'success'",
    "  if (current === 'fail') { process.stderr.write('fake credential helper cancelled'); process.exit(1) }",
    "  process.stdout.write('username=fake-alice\\npassword=fake-secret-token\\n')",
    '})',
  ].join('\n'), 'utf8')
  const quote = (value: string): string => "'" + value.replace(/'/g, "'\\''") + "'"
  const helperCommand = '!' + quote(process.execPath.replace(/\\/g, '/')) + ' ' + quote(helperFile.replace(/\\/g, '/'))
  await writeFile(configFile, '[credential]\n\thelper = ' + helperCommand + '\n', 'utf8')
  await writeFile(askpassFile, 'process.exit(1)\n', 'utf8')
  let askpassPath: string
  if (process.platform === 'win32') {
    askpassPath = join(dir, 'askpass.cmd')
    await writeFile(askpassPath, '@echo off\r\n"' + process.execPath + '" "' + askpassFile + '" %*\r\n', 'utf8')
  } else {
    askpassPath = join(dir, 'askpass.sh')
    await writeFile(askpassPath, '#!/bin/sh\nexit 1\n', 'utf8')
    await chmod(askpassPath, 0o755)
  }
  const previous = {
    GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
    GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
    GIT_ASKPASS: process.env.GIT_ASKPASS,
    GIT_ASKPASS_REQUIRE: process.env.GIT_ASKPASS_REQUIRE,
  }
  process.env.GIT_CONFIG_GLOBAL = configFile
  process.env.GIT_CONFIG_NOSYSTEM = '1'
  process.env.GIT_ASKPASS = askpassPath
  process.env.GIT_ASKPASS_REQUIRE = 'force'
  try {
    return await task({ dir, captureFile, envFile, modeFile })
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function setup() {
  const h = await createHarness()
  onTestFinished(h.cleanup)
  const service = new VicissitudePlumeService(h.ctx, { stateDir: h.stateDir })
  await service.store.ready
  return { h, service }
}

describe('credential host normalization', () => {
  it('accepts hostnames and https URLs and rejects unsafe or non-https values', () => {
    expect(normalizeCredentialHost('github.com')).toBe('github.com')
    expect(normalizeCredentialHost('  https://GitHub.com:8443/acme/wiki.git  ')).toBe('github.com:8443')
    expect(normalizeCredentialHost('')).toBeNull()
    expect(normalizeCredentialHost(null)).toBeNull()
    expect(() => normalizeCredentialHost('http://github.com')).toThrow(/https/)
    expect(() => normalizeCredentialHost('user:secret@github.com')).toThrow()
    expect(() => normalizeCredentialHost('not a host')).toThrow()
  })
})

describe('system Git credential-helper sign-in through loginCredential RPC', () => {
  it('stores the returned token through DSH credentials without exposing it in snapshots or state files', async () => {
    const { h, service } = await setup()
    await withFakeGitLogin('success', async fixture => {
      const added = await service.addCredential({
        name: 'GitHub HTTPS', type: 'https', username: 'alice', host: 'https://GitHub.com/acme/wiki.git',
      })
      const credential = added.credentials[0]!
      expect(credential.host).toBe('github.com')

      await service.credentials.setSecret(credential.credentialId, 'stale-in-dsh-token')
      const result = await service.loginCredential(credential.credentialId)
      expect(result.ok).toBe(true)
      expect(result.message).toContain('login completed')
      const view = result.snapshot.credentials.find(entry => entry.credentialId === credential.credentialId)
      expect(view).toMatchObject({ host: 'github.com', username: 'fake-alice', secretSet: true })
      expect(JSON.stringify(result.snapshot)).not.toContain('fake-secret-token')
      expect(JSON.stringify(await service.state())).not.toContain('fake-secret-token')
      expect(await service.credentials.readSecret(credential.credentialId)).toBe('fake-secret-token')
      const persisted = await readFile(join(h.stateDir, 'credentials.json'), 'utf8')
      expect(persisted).not.toContain('fake-secret-token')
      expect(persisted).toContain('"host": "github.com"')

      const captured = await readFile(fixture.captureFile, 'utf8')
      expect(captured).toContain('protocol=https')
      expect(captured).toContain('host=github.com')
      expect(captured).toContain('username=alice')
      const helperEnv = JSON.parse(await readFile(fixture.envFile, 'utf8')) as Record<string, unknown>
      expect(helperEnv).toMatchObject({ terminalPrompt: '1', gcmInteractive: 'always', hasVicissitudeSecret: false })
    })
  })

  it('keeps the credential when the helper fails or cancels and returns a readable failure', async () => {
    const { service } = await setup()
    await withFakeGitLogin('fail', async () => {
      const added = await service.addCredential({
        name: 'Failing login', type: 'https', username: 'alice', host: 'github.com',
      })
      const credential = added.credentials[0]!
      const result = await service.loginCredential(credential.credentialId)
      expect(result.ok).toBe(false)
      expect(['WIKI_AUTH_FAILED', 'WIKI_GIT_FAILED']).toContain(result.code)
      expect(result.message.length).toBeGreaterThan(0)
      expect(result.message).not.toContain('fake-secret-token')
      expect(result.snapshot.credentials).toHaveLength(1)
      expect(result.snapshot.credentials[0]).toMatchObject({
        credentialId: credential.credentialId, host: 'github.com', secretSet: false,
      })
      expect(await service.credentials.readSecret(credential.credentialId)).toBeUndefined()
    })
  })

  it('returns structured failures for missing host, SSH credentials, and unknown ids without dropping records', async () => {
    const { service } = await setup()
    await expect(service.addCredential({
      name: 'Bad host', type: 'https', username: 'alice', host: 'http://github.com',
    })).rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_INVALID_INPUT' })

    const noHost = await service.addCredential({ name: 'No host', type: 'https', username: 'alice' })
    const noHostId = noHost.credentials[0]!.credentialId
    const missingHost = await service.loginCredential(noHostId)
    expect(missingHost.ok).toBe(false)
    expect(missingHost.code).toBe('WIKI_INVALID_INPUT')
    expect(missingHost.message).toMatch(/server address/i)
    expect(missingHost.snapshot.credentials.some(entry => entry.credentialId === noHostId)).toBe(true)

    const ssh = await service.addCredential({ name: 'SSH', type: 'ssh', host: 'github.com' })
    expect(ssh.credentials.find(entry => entry.name === 'SSH')?.username).toBeNull()
    const sshId = ssh.credentials.find(entry => entry.name === 'SSH')!.credentialId
    const sshLogin = await service.loginCredential(sshId)
    expect(sshLogin.ok).toBe(false)
    expect(sshLogin.code).toBe('WIKI_INVALID_INPUT')
    expect(sshLogin.message).toMatch(/HTTPS/)

    const unknown = await service.loginCredential('cred_missing')
    expect(unknown.ok).toBe(false)
    expect(unknown.code).toBe('WIKI_CREDENTIAL_NOT_FOUND')
  })

  it('requires a non-empty username for HTTPS create/update but allows SSH', async () => {
    const { service } = await setup()
    await expect(service.addCredential({ name: 'No username', type: 'https' }))
      .rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_INVALID_INPUT' })
    await expect(service.addCredential({ name: 'Blank username', type: 'https', username: '   ' }))
      .rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_INVALID_INPUT' })
    const https = await service.addCredential({ name: 'HTTPS with username', type: 'https', username: 'alice' })
    const id = https.credentials.find(entry => entry.name === 'HTTPS with username')!.credentialId
    await expect(service.updateCredential({ credentialId: id, name: 'HTTPS with username', type: 'https', username: '' }))
      .rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_INVALID_INPUT' })
    expect((await service.state()).credentials.find(entry => entry.credentialId === id)?.username).toBe('alice')
    const ssh = await service.addCredential({ name: 'SSH no username', type: 'ssh' })
    expect(ssh.credentials.find(entry => entry.name === 'SSH no username')?.username).toBeNull()
  })

  it('normalizes legacy credentials without a host to null and lets an edit fill the host', async () => {
    const h = await createHarness()
    onTestFinished(h.cleanup)
    await writeFile(join(h.stateDir, 'credentials.json'), JSON.stringify({
      version: 1,
      credentials: [{
        credentialId: 'cred_legacy', name: 'Legacy HTTPS', type: 'https',
        createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      }],
    }), 'utf8')
    const store = new StateStore(h.stateDir)
    await store.ready
    expect((await store.read()).credentials[0]?.host).toBeNull()
    const service = new VicissitudePlumeService(h.ctx, { stateDir: h.stateDir })
    await service.store.ready
    const snapshot = await service.state()
    expect(snapshot.credentials[0]?.host).toBeNull()
    expect(snapshot.credentials[0]?.username).toBeNull()
    expect(JSON.stringify(snapshot)).not.toContain('"secret"')
    const noHostLogin = await service.loginCredential('cred_legacy')
    expect(noHostLogin.ok).toBe(false)
    expect(noHostLogin.code).toBe('WIKI_INVALID_INPUT')

    await expect(service.updateCredential({
      credentialId: 'cred_legacy', name: 'Legacy HTTPS', type: 'https', host: 'github.com',
    })).rejects.toMatchObject({ code: 'vicissitudePlume/WIKI_INVALID_INPUT' })
    const edited = await service.updateCredential({
      credentialId: 'cred_legacy', name: 'Legacy HTTPS', type: 'https', username: 'legacy', host: 'https://github.com/org/repo.git',
    })
    expect(edited.credentials[0]?.host).toBe('github.com')
  })
})
