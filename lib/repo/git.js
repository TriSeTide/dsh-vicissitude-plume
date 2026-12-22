/**
 * Git CLI adapter: argument-array calls only, bounded by timeout and abort
 * signal, with GIT_TERMINAL_PROMPT disabled and secret-free logging.
 * @module @trisetide/vicissitude-plume/repo/git
 */
import { spawn } from 'node:child_process';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WikiError, errorMessage } from "../errors.js";
/** Mask userinfo from URLs before they reach an error message or log. */
export function redactLocation(location) {
    const trimmed = location.trim();
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
        try {
            const url = new URL(trimmed);
            if (url.username !== '' || url.password !== '')
                url.username = '***';
            if (url.password !== '')
                url.password = '';
            return url.toString();
        }
        catch {
            return trimmed.replace(/(\/\/)[^/@]+@/, '$1***@');
        }
    }
    // scp-like syntax: user@host:path
    return trimmed.replace(/^[^/@\s]+@(?=[^/\s]+:)/, '***@');
}
/** Mask every remote URL found in free text. */
export function redactText(text) {
    return text
        .replace(/https?:\/\/[^\s'\"]+/g, match => redactLocation(match))
        .replace(/ssh:\/\/[^\s'\"]+/g, match => redactLocation(match))
        .replace(/([A-Za-z0-9._-]+)@([A-Za-z0-9._-]+):([^\s'\"]+)/g, '***@$2:$3');
}
function mergeEnv(extra) {
    return {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        LC_ALL: 'C',
        ...extra,
    };
}
/** Spawn git with no shell and return raw stdout/stderr. */
export async function runGit(args, options = {}) {
    const timeoutMs = options.timeoutMs ?? 60_000;
    const child = spawn('git', [...args], {
        cwd: options.cwd,
        env: mergeEnv(options.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
    });
    const stdout = [];
    const stderr = [];
    let settled = false;
    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
    }, Math.max(1, timeoutMs));
    const onAbort = () => { child.kill(); };
    if (options.signal !== undefined) {
        if (options.signal.aborted) {
            child.kill();
        }
        else {
            options.signal.addEventListener('abort', onAbort, { once: true });
        }
    }
    const result = await new Promise((resolve, reject) => {
        const fail = (error) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', onAbort);
            const code = error?.code;
            if (code === 'ENOENT') {
                reject(new WikiError('WIKI_GIT_UNAVAILABLE', 'git executable not found on PATH'));
            }
            else {
                reject(new WikiError('WIKI_GIT_FAILED', `git failed to start: ${redactText(errorMessage(error))}`, { cause: error }));
            }
        };
        child.on('error', fail);
        child.stdout.on('data', (chunk) => { stdout.push(chunk); });
        child.stderr.on('data', (chunk) => { stderr.push(chunk); });
        child.on('close', (code) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', onAbort);
            const stderrText = Buffer.concat(stderr).toString('utf8');
            if (timedOut) {
                reject(new WikiError('WIKI_GIT_FAILED', `git timed out after ${String(timeoutMs)}ms: ${redactText(stderrText.trim())}`));
                return;
            }
            if (options.signal?.aborted) {
                reject(new WikiError('WIKI_GIT_FAILED', 'git operation aborted'));
                return;
            }
            resolve({ stdout: Buffer.concat(stdout), stderr: stderrText, code: code ?? 1 });
        });
        if (options.input !== undefined) {
            child.stdin.end(options.input);
        }
        else {
            child.stdin.end();
        }
    });
    if (result.code !== 0 && options.allowNonZero !== true) {
        const detail = redactText(result.stderr.trim() || `exit code ${String(result.code)}`);
        throw new WikiError(classifyGitFailure(result.stderr), `git ${args.filter(a => !a.startsWith('-c')).slice(0, 3).join(' ')} failed: ${detail}`);
    }
    return result;
}
/** Run git and trim stdout as UTF-8 text. */
export async function gitText(args, options = {}) {
    const result = await runGit(args, options);
    return result.stdout.toString('utf8').trim();
}
/** Classify a git stderr failure into a plugin code. */
export function classifyGitFailure(stderr) {
    const text = stderr.toLowerCase();
    if (text.includes('authentication failed')
        || text.includes('could not read username')
        || text.includes('could not read password')
        || text.includes('permission denied')
        || text.includes('terminal prompts disabled')
        || text.includes('access denied')
        || text.includes('repository not found')
        || text.includes('invalid username or password')
        || text.includes('please tell me who you are'))
        return 'WIKI_AUTH_FAILED';
    return 'WIKI_GIT_FAILED';
}
/**
 * A per-call environment that answers git's askpass from memory.
 * The secret travels only through the child environment; no file holds it.
 */
export class GitAskpass {
    stateDir;
    ready;
    constructor(stateDir) {
        this.stateDir = stateDir;
    }
    async prepare() {
        this.ready ??= (async () => {
            const dir = join(this.stateDir, 'git-helper');
            await mkdir(dir, { recursive: true, mode: 0o700 });
            const script = join(dir, 'askpass.cjs');
            await writeFile(script, [
                "const prompt = process.argv[2] || ''",
                "const secret = process.env.VICISSITUDE_GIT_SECRET || ''",
                "const username = process.env.VICISSITUDE_GIT_USERNAME || 'git'",
                "process.stdout.write(/username/i.test(prompt) ? username : secret)",
                "// @ts-nocheck",
            ].join('\n'), { encoding: 'utf8', mode: 0o600 });
            if (process.platform === 'win32') {
                const wrapper = join(dir, 'askpass.cmd');
                await writeFile(wrapper, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`, { encoding: 'utf8' });
                return wrapper;
            }
            const wrapper = join(dir, 'askpass.sh');
            await writeFile(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { encoding: 'utf8', mode: 0o700 });
            await chmod(wrapper, 0o700);
            return wrapper;
        })();
        return await this.ready;
    }
    /** Environment additions for one git invocation using this credential. */
    async env(secret) {
        const askpass = await this.prepare();
        return {
            GIT_ASKPASS: askpass,
            GIT_ASKPASS_REQUIRE: 'force',
            SSH_ASKPASS: askpass,
            VICISSITUDE_GIT_SECRET: secret.secret,
            VICISSITUDE_GIT_USERNAME: secret.username || 'git',
        };
    }
    /** Prefix that clears system helper influence when an explicit secret is used. */
    static configArgs() {
        return ['-c', 'credential.helper='];
    }
}
//# sourceMappingURL=git.js.map