/**
 * Per-repository git invocation with optional stored HTTPS credential
 * injection. The secret is resolved from DSH credentials for each call and
 * passed only through the child environment.
 * @module @trisetide/vicissitude-plume/repo/exec
 */
import { runGit } from "./git.js";
/** Bound git runner for one repository record. */
export class RepoGit {
    deps;
    repo;
    constructor(deps, repo) {
        this.deps = deps;
        this.repo = repo;
    }
    async auth() {
        const secret = await this.deps.credentials.secretFor(this.repo.credentialRef);
        if (secret === undefined)
            return { prefix: [], env: {} };
        return {
            prefix: ['-c', 'credential.helper='],
            env: await this.deps.askpass.env(secret),
        };
    }
    /** Run git against the repository with auth and env merged. */
    async run(args, options = {}) {
        const auth = await this.auth();
        return await runGit([...auth.prefix, ...args], {
            ...options,
            cwd: this.repo.localPath,
            env: { ...options.env, ...auth.env },
        });
    }
    /** Run git and return trimmed UTF-8 stdout. */
    async text(args, options = {}) {
        return (await this.run(args, options)).stdout.toString('utf8').trim();
    }
}
//# sourceMappingURL=exec.js.map