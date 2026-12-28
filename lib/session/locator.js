/**
 * Resolve a Session's working directory and its DSH workspace identity.
 * Uses the workspace registry when available; falls back to a normalized
 * canonical path only when no workspace identity can be recognized.
 * @module @trisetide/vicissitude-plume/session/locator
 */
import { realpath } from 'node:fs/promises';
import { resolve as resolvePath } from 'node:path';
/** Normalize a path for workspace-key comparison. */
export async function normalizeWorkspacePath(path) {
    let canonical = resolvePath(path);
    try {
        canonical = await realpath(canonical);
    }
    catch { /* path may not exist yet */ }
    canonical = canonical.replace(/\\/g, '/');
    if (canonical.length > 1 && canonical.endsWith('/'))
        canonical = canonical.slice(0, -1);
    if (process.platform === 'win32')
        canonical = canonical.toLowerCase();
    return canonical;
}
/** Session → cwd and workspace-key resolver over optional DSH services. */
export class SessionLocator {
    ctx;
    constructor(ctx) {
        this.ctx = ctx;
    }
    agents() {
        const registry = this.ctx.get('agents');
        try {
            return registry?.list() ?? [];
        }
        catch {
            return [];
        }
    }
    /** Best-effort Session header lookup: live Agent, session store, then session query. */
    async headerFor(sessionId, signal) {
        const live = this.agents().find(agent => agent.session.id === sessionId);
        if (live !== undefined)
            return live.session.header;
        const store = this.ctx.get('sessions');
        try {
            const session = store?.get(sessionId);
            if (session !== undefined)
                return session.header;
        }
        catch { /* optional */ }
        const query = this.ctx.get('sessionQuery');
        if (query !== undefined) {
            try {
                const records = await query.listSessions(signal);
                const found = records.find(record => record.header.id === sessionId);
                if (found !== undefined)
                    return found.header;
            }
            catch { /* optional */ }
        }
        return undefined;
    }
    /** Best-effort cwd lookup across live agents, the session store, and queries. */
    async cwdFor(sessionId, signal) {
        const live = this.agents().find(agent => agent.session.id === sessionId);
        if (live?.session.header.cwd !== undefined)
            return live.session.header.cwd;
        const store = this.ctx.get('sessions');
        try {
            const session = store?.get(sessionId);
            if (session?.header.cwd !== undefined)
                return session.header.cwd;
        }
        catch { /* optional */ }
        const query = this.ctx.get('sessionQuery');
        if (query !== undefined) {
            try {
                const records = await query.listSessions(signal);
                const found = records.find(record => record.header.id === sessionId);
                if (found?.header.cwd !== undefined)
                    return found.header.cwd;
            }
            catch { /* optional */ }
        }
        const controller = this.ctx.get('sessionController');
        if (controller?.list !== undefined) {
            try {
                const items = (await controller.list({}, signal ?? new AbortController().signal)).items;
                const found = items.find(item => item.sessionId === sessionId);
                if (found?.cwd !== undefined)
                    return found.cwd;
            }
            catch { /* optional */ }
        }
        return undefined;
    }
    /** Best-effort session creation timestamp (epoch ms) used to distinguish new vs pre-existing sessions. */
    async createdAtFor(sessionId) {
        return (await this.headerFor(sessionId))?.createdAt;
    }
    /** Stable workspace key: workspace:<id> when recognized, else canonical path. */
    async workspaceKeyFor(sessionId, cwdHint, signal) {
        const registry = this.ctx.get('workspaceRegistry');
        let workspaces = [];
        try {
            workspaces = registry?.list() ?? [];
        }
        catch {
            workspaces = [];
        }
        const byMembership = workspaces.find(workspace => workspace.sessionIds.includes(sessionId));
        if (byMembership !== undefined)
            return `workspace:${byMembership.id}`;
        const cwd = cwdHint ?? await this.cwdFor(sessionId, signal);
        if (cwd === undefined || cwd.trim() === '')
            return `session:${sessionId}`;
        const normalized = await normalizeWorkspacePath(cwd);
        for (const workspace of workspaces) {
            let directory;
            try {
                directory = registry.environents.mainDirectory(workspace.defaultEnvironmentId);
            }
            catch {
                continue;
            }
            const workspacePath = await normalizeWorkspacePath(directory);
            if (workspacePath === normalized)
                return `workspace:${workspace.id}`;
        }
        return `path:${normalized}`;
    }
}
//# sourceMappingURL=locator.js.map