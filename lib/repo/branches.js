/**
 * Target-branch helpers shared by the five tools and the browser RPC.
 * A branch is always a local branch name validated with `git check-ref-format`
 * and resolved through `refs/heads/<name>`; arbitrary revisions are never
 * accepted as branch names.
 * @module @trisetide/vicissitude-plume/repo/branches
 */
import { WikiError } from "../errors.js";
import { runGit } from "./git.js";
import { branchCommit, listLocalBranches } from "./gitRepo.js";
const BRANCH_FORMAT_HINT = 'use a plain local branch name such as feature/topic';
/** Validate a local branch name (not a revision) through git check-ref-format. */
export async function validateBranchName(cwd, value, signal) {
    if (typeof value !== 'string')
        throw new WikiError('WIKI_INVALID_INPUT', 'branch must be a string');
    const name = value.trim();
    if (name === '')
        throw new WikiError('WIKI_INVALID_INPUT', 'branch name must not be empty');
    if (name.startsWith('-') || name === 'HEAD' || name === '@' || name.startsWith('refs/')) {
        throw new WikiError('WIKI_INVALID_INPUT', `invalid branch name: ${name}; ${BRANCH_FORMAT_HINT}`);
    }
    const result = await runGit(['check-ref-format', `refs/heads/${name}`], {
        cwd, allowNonZero: true, ...(signal === undefined ? {} : { signal }),
    });
    if (result.code !== 0)
        throw new WikiError('WIKI_INVALID_INPUT', `invalid branch name: ${name}; ${BRANCH_FORMAT_HINT}`);
    return name;
}
/** Error that always lists the local branches the caller can choose instead. */
export function branchNotFoundError(branch, defaultBranch, availableBranches) {
    const available = availableBranches.length === 0 ? '(none)' : availableBranches.join(', ');
    const suffix = branch === defaultBranch ? ' (the repository default branch)' : '';
    return new WikiError('WIKI_BRANCH_NOT_FOUND', `branch "${branch}" does not exist in this Wiki repository${suffix}; available branches: ${available}`, { details: { branch, defaultBranch, availableBranches: [...availableBranches] } });
}
/** Resolve an optional branch argument to an existing local branch and its HEAD commit. */
export async function resolveBranch(manager, repoId, requested, signal) {
    const record = await manager.requireRecord(repoId);
    const availableBranches = await listLocalBranches(record.localPath, signal);
    const branch = requested === undefined
        ? record.branch
        : await validateBranchName(record.localPath, requested, signal);
    const head = await branchCommit(record.localPath, branch, signal);
    if (head === undefined)
        throw branchNotFoundError(branch, record.branch, availableBranches);
    return { record, branch, head, availableBranches, isDefault: branch === record.branch };
}
//# sourceMappingURL=branches.js.map