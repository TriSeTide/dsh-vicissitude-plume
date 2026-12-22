/**
 * LLM Wiki repository format checks and fresh initial structure.
 * @module @trisetide/vicissitude-plume/repo/init
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WikiError } from "../errors.js";
import { newPageId, parseWikiFormat, serializePage, WIKI_FORMAT_JSON } from "../wiki/pages.js";
import { commitInfo, identityArgs, listTree, readObject, worktreeStatus } from "./gitRepo.js";
import { runGit } from "./git.js";
export const MINIMAL_INDEX_BODY = [
    '# Index',
    '',
    'This is the index page of this LLM Wiki. Use wiki_commit to add or revise pages.',
    '',
].join('\n');
export function minimalIndexPage() {
    return serializePage({
        pageId: newPageId(),
        title: 'Index',
        kind: 'index',
        aliases: [],
        status: 'active',
        sources: [],
    }, MINIMAL_INDEX_BODY);
}
/** Write the minimal tracked structure into a fresh empty directory. */
export async function writeInitialWikiFiles(directory) {
    await mkdir(join(directory, 'wiki'), { recursive: true });
    await writeFile(join(directory, 'llm-wiki.json'), WIKI_FORMAT_JSON, 'utf8');
    await writeFile(join(directory, '.gitignore'), '.cache/\n', 'utf8');
    await writeFile(join(directory, 'wiki', 'index.md'), minimalIndexPage(), 'utf8');
}
/** Validate llm-wiki.json and the wiki tree at one git revision. */
export async function validateWikiRevision(cwd, ref, signal) {
    const entries = await listTree(cwd, ref, ['llm-wiki.json', 'wiki'], signal);
    const formatEntry = entries.find(entry => entry.path === 'llm-wiki.json');
    if (formatEntry === undefined)
        return { ok: false, error: 'llm-wiki.json is missing at the selected revision' };
    const formatBytes = await readObject(cwd, formatEntry.oid, signal);
    const parsed = parseWikiFormat(formatBytes.toString('utf8'));
    if (!parsed.ok)
        return { ok: false, error: parsed.error };
    const wikiFiles = entries.filter(entry => entry.path.startsWith('wiki/') && entry.path.endsWith('.md') && entry.type === 'blob');
    if (wikiFiles.length === 0)
        return { ok: false, error: 'wiki/ contains no Markdown pages' };
    return { ok: true, wikiFiles: wikiFiles.length };
}
/** Validate a working directory's HEAD as a compatible LLM Wiki or throw. */
export async function assertCompatibleWiki(cwd, ref, signal) {
    const result = await validateWikiRevision(cwd, ref, signal);
    if (!result.ok) {
        throw new WikiError('WIKI_REPO_NOT_COMPATIBLE', `not an LLM Wiki repository: ${result.error}`);
    }
}
/** Human-readable summary of the latest commit for a status view. */
export async function headSummary(cwd, head, signal) {
    try {
        const info = await commitInfo(cwd, head, signal);
        return info.message.split('\n')[0] ?? '';
    }
    catch {
        return '';
    }
}
/**
 * Ensure an attached existing Wiki tracks .cache/ in .gitignore (FR-STORE-01).
 * Only runs when the worktree is clean; the additive commit touches .gitignore
 * alone and follows the configured commit identity.
 */
export async function ensureGitignoreCacheRule(cwd, identity, signal) {
    const signalOption = signal === undefined ? {} : { signal };
    const show = await runGit(['show', 'HEAD:.gitignore'], { cwd, allowNonZero: true, ...signalOption });
    const tracked = show.code === 0 ? show.stdout.toString('utf8') : '';
    const hasRule = tracked.split(/\r?\n/).some(line => { const value = line.trim(); return value === '.cache/' || value === '.cache'; });
    if (hasRule)
        return;
    const status = await worktreeStatus(cwd, signal);
    if (!status.clean)
        return;
    const file = join(cwd, '.gitignore');
    let previous = '';
    try {
        previous = await readFile(file, 'utf8');
    }
    catch {
        previous = '';
    }
    const suffix = previous === '' || previous.endsWith('\n') ? '' : '\n';
    await writeFile(file, `${previous}${suffix}.cache/\n`, 'utf8');
    await runGit(['add', '--', '.gitignore'], { cwd, ...signalOption });
    try {
        await runGit([...identityArgs(identity), 'commit', '--no-verify', '-m', 'chore: ignore LLM Wiki cache', '--', '.gitignore'], { cwd, timeoutMs: 120_000, ...signalOption });
    }
    catch (error) {
        await runGit(['reset', '-q', '--', '.gitignore'], { cwd, allowNonZero: true, ...signalOption });
        await writeFile(file, previous, 'utf8').catch(() => undefined);
        throw error;
    }
}
//# sourceMappingURL=init.js.map