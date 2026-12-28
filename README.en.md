# vicissitude-plume · Vicissitude-Plume

> **A multi-repository LLM Wiki memory plugin for DSH**: connect Git-backed Markdown knowledge bases to sessions so the model can search, read, commit and lint long-term memory on demand.

## What this plugin is

A standalone plugin that installs into any DSH profile. Configure one or more Git-backed Wiki repositories in Settings; after a session picks its Wiki from the top picker, the model can search, read, commit and lint pages through five ordinary tools and receives that repository's long-term memory guidance plus an optional Git-backed short index overview in its system prompt. You can also inspect pages, links, sources and history in the read-only browser in the left sidebar.

The authoritative text is `wiki/**.md` in the repository and the history is in Git. SQLite is only a disposable, rebuildable search cache per repository and branch. The plugin does not create memory sessions, manage presets, or depend on other ElyH plugins.

## Use cases

- **Long-term memory**: let the model write important conclusions into verifiable, revisable, linked Markdown pages instead of leaving them in chat history.
- **Several independent repositories**: keep personal memory, work notes and project knowledge in separate Git repositories. A session picks one Wiki; there is no cross-repository search or automatic merging.
- **Work across branches**: within one conversation, the model can name a target branch on each tool call, reading the main branch or committing to an experimental branch without switching the worktree.
- **Browse directly**: use the Wiki browser in the sidebar to inspect pages, search results, sources, backlinks, old versions and diffs.
- **Who it is for**: DSH users who keep personal knowledge in Git and Markdown and want an agent to look up, record and revise that Wiki on demand.

## Advantages

- **You own the source**: plain Markdown and Git history remain readable, revertible, portable and recoverable without the plugin.
- **Auditable writes**: `wiki_commit` is the only write entry; one batch becomes one Git commit. Failed validation, stale revisions or conflicts reject the whole batch and leave no partial change.
- **Branch isolation**: reading, searching, history and lint use the target branch HEAD snapshot. Committing to a branch that is not checked out never stages, resets or overwrites uncommitted worktree changes.
- **Separate credentials**: Git credential profiles are reusable standalone entries. HTTPS tokens live in the DSH credentials service, SSH uses the system ssh-agent, and repositories and state files never contain plaintext tokens.
- **Available per session**: only sessions with a selected Wiki repository receive the five tools; the plugin does not take over a tool-management plugin's own switches.
- **Bilingual UI**: the settings page, repository picker, read-only browser and error messages have Chinese and English interface copy.

## Features

### Multiple repositories and session selection

- Add, edit or delete multiple Wiki repositories in **Settings → Wiki memory**, using an absolute local path or a remote Git URL.
- A compact Wiki dropdown sits in the top option row of a blank new session and in the right side of an existing session's header; the default is **Do not use a Wiki**. A new session inherits its workspace's last selection.
- A selection takes effect from the next model step; that repository's memory prompt and short index overview are injected on the same step boundary. Sessions without a selected repository — and their subagents — do not see the five Wiki tools and receive neither prompt nor overview. Subagents of a session with a repository share its effective binding, so turning the parent on or off applies to the whole subtree.
- Empty repositories can be initialized to the `llm-wiki.json` layout; existing valid Wiki repositories attach directly; non-empty ordinary Git repositories are never overwritten.

### Memory prompt and short index overview

- The default text includes a “make memory a network” section: when writing about an existing related page, cite it in the body as `[[target pageId|display text]]` (confirm the `pageId` with `wiki_search`/`wiki_read` first). Link only real, relevant pages and do not rely on `Index` alone; when revising a page, keep and add meaningful citations.
- Each Wiki repository stores its own editable **memory prompt text** (there is no per-repository enable switch and no fixed character limit). New repositories use the built-in “Wiki long-term memory” text by default; old state without `prompt` loads that default, old `{ enabled, text }` records migrate to text only, missing or malformed stored values fall back to the default text, and an explicitly saved empty text is preserved.
- A **Memory prompt** button sits to the right of **Delete** on every repository card in Settings. Its dialog only edits multiline text, restores the default, saves or cancels; it has no enable/disable switch.
- Injection is controlled by **two independent session-level switches** at the bottom of the top Wiki picker menu, shown only while a concrete repository is selected: **Auto-inject memory prompt** and **Auto-inject short index overview** (Chinese: 「自动注入记忆提示词」「自动注入短索引总览」). Both default to `true` and are stored in that Session's binding (`session-bindings.json`). A new Session inherits only the workspace's repository selection, never non-default switches. **Do not use a Wiki** hides both switches and injects neither prompt nor overview (the five tools stay hidden) regardless of stored values; switching to another repository keeps applying that Session's saved values. **Subagents (including nested levels) share their top-level Session's effective binding and both switches**: selecting or clearing the parent repository or toggling a switch applies to every subagent; they keep no separate effective binding. Ordinary forks do not inherit.
- Only while a Session selects a repository and the matching switch is on does DSH's official `systemPrompt` Agent-scoped section receive text: the memory prompt comes from repository settings (section `vicissitude-plume:wiki-memory`, order 400); the short index overview is the body of the active Markdown page `wiki/overview.md` at the selected repository's **default-branch HEAD** (section `vicissitude-plume:wiki-overview`, order 410, after the memory prompt). Both use `interpolate:false`, are never written into a repository, are not sent as user messages and do not use `agent.inject`.
- The overview is read directly from the committed Git blob on the default branch (not SQLite, not duplicated in plugin state), is never auto-created, never truncated and has no character limit. Missing, empty/whitespace-only or archived overview pages produce an empty section. Successful `wiki_commit` changes to the overview, selection or switch changes, repository default-branch/config changes, unload, and a fast-forward from DSH startup, the first step of a turn, or the manual **Pull code and rebuild index** button that moves the default branch HEAD refresh or remove the sections; there is no polling.
- Both sections are active at session start (including new sessions inheriting a workspace selection), and DSH rebuilds the system head from the active sections after context compaction, so both remain present. After text/switch edits or selection changes, the next model step uses the same new state for prompt assembly, tool gating and step pinning.

### Five model tools

| Tool | Purpose |
|---|---|
| `wiki_search` | Search the target branch for candidate pages and return titles, paths, revisions and snippets. |
| `wiki_read` | Read a page, links/backlinks, sources, or current and historical versions, with offset/limit continuation. |
| `wiki_commit` | Create, revise, archive or restore pages, or add an immutable source and raw snapshot with `createSource`; each batch is one Git commit with at most 200 operations and supports idempotent retry. |
| `wiki_history` | List a page's commit history, commit note and diffs. |
| `wiki_lint` | Report broken links, missing sources, duplicate aliases, index omissions and search-cache state without editing pages. |

- Every tool accepts an optional `branch`; when omitted, it targets the repository's **default branch**.
- `wiki_commit` also accepts `createBranch: true`. This requires an explicit missing `branch` and creates it from the default branch HEAD before committing; it never creates branches automatically.
- Every `wiki_commit` first preflights origin under the repository write lock: `git fetch --no-tags origin` and compare the local target branch with `refs/remotes/origin/<branch>` (or the default branch HEAD for `createBranch`). If local HEAD is an ancestor of remote HEAD it fast-forwards safely, then runs snapshot / `baseRevision` / fingerprint / commit / push against the new HEAD. A local-ahead branch is kept; diverged histories return `WIKI_REMOTE_DIVERGED` without committing or overwriting; fetch authentication/network failures record state and safely refuse the commit; local repositories without `origin` keep working.
- `wiki_commit` accepts at most 200 operations per call (page operations and `createSource` combined). `createSource` writes `sources/<sourceId>.json` and an optional `raw/` snapshot from `record` and `rawContent` in the same commit; existing source IDs and raw paths are immutable, and `sourceRefs` can refer to a source created in the same batch.
- Missing or invalid branch names produce an error with the available branch list.

### Read-only Wiki browser

- **Wiki browser** in the left sidebar is a full-width main page: a page/search-result list beside a Markdown reading pane on desktop, collapsing to one column on narrow screens.
- The **View branch** dropdown lets you read any local branch; browsing, search, reading, history and lint follow the selected branch.
- The header has a **Pull code and rebuild index** button for the selected repository and current **View branch**: it runs generic `git fetch --no-tags origin` and only fast-forwards when local HEAD is an ancestor of remote HEAD; divergence, fetch failures or dirty/untracked worktrees are rejected safely with visible errors. While running the button is disabled/busy to prevent duplicate clicks; success reloads the list, the current page and any loaded lint, and force-checks `SearchService.ensureFresh` for that branch's SQLite index even when up to date, locally ahead or without an origin. It never pushes, merges, rebases or forces.
- It supports search, including archived pages, links and backlinks, raw sources, old versions, read-more paging, history pagination and lint results.
- The browser never edits page content; apart from the fetch + safe fast-forward **Pull code and rebuild index** button it is read-only. Writes happen only through the model's `wiki_commit` or by editing the Git repository directly.
- A **Pages / Graph** switch at the top opens a read-only 2D SVG **knowledge graph** built from the viewed branch HEAD pages and real `[[pageId|text]]` references (`browserGraph`, no third-party graph library). Nodes are colored by kind and sized by connection count; the view supports a global graph or a local graph centered on the selected page (depth 1–3), kind/keyword filters, show/hide orphans and archived pages, hover highlighting with neighbor counts, click-to-open page, and zoom/pan/fit. The faint dashed lines shown by default are **same-folder helper links** for layout grouping only; they are not citations and can be turned off in the sidebar. The graph never modifies the repository or SQLite.

### Settings, credentials and sync

- Each repository card shows its default branch, current checkout, available branches, worktree state, pending commits, and per-branch sync state and latest error.
- Auto-push after commit is optional; pushes always use the repository's selected Git credential and are never forced. Generic remote synchronization has four automatic/manual entry points: **DSH startup (plugin load)** launches a non-blocking `init()` pass that sequentially pulls every configured repository's default branch once (`service.startupSync` is awaitable; no-origin repositories are skipped, failures record branch sync state and the remaining repositories continue); the first `agent/pre-step` of each new turn for a session with a selected repository; every `wiki_commit` preflight; and the manual **Pull code and rebuild index** button on each Settings repository card (default branch) and in the Wiki browser header (current branch). `retrySync` additionally pulls safely before pushing. All use the same generic `git fetch --no-tags origin` and compare the local branch with its remote tracking ref: when local HEAD is an ancestor of remote HEAD it fast-forwards—the checked-out branch reuses `pendingReconcile` + `git read-tree` to update the worktree safely and rebuilds that branch's SQLite search index, while a non-checked-out branch only advances its local ref with CAS and rebuilds that branch's cache; prompt/overview caches refresh too. A local-ahead branch is left as is; a dirty/untracked worktree is never overwritten. Diverged local and remote histories mark only that branch as diverged and stop—no automatic merge, rebase or force push. All remotes and hosting providers use the same generic Git CLI, with no provider-specific API and no timer polling.
- Every Settings repository card has the same **Pull code and rebuild index** button, calling `pullRepo(repoId)` for the default branch (the browser passes its current branch). While busy it is disabled with `aria-busy`, success refreshes the HostSnapshot with a completion notice, and failure shows the real error. This manual RPC never pushes.
- HTTPS credentials take a required username and an optional Git server address. Saving a hosted HTTPS credential attempts a system Git credential-helper sign-in window; if there is no window or it fails, the interface links to the generic Token guide for setting an access token manually.
- Modal forms show busy/initializing feedback, retain input on error, allow connection tests, and restore focus when closed.
- No fixed Git commit identity is stored. Commit author and committer come from each repository's own Git configuration (`user.name` / `user.email`).

## Requirements

| Dependency | Version or note |
|---|---|
| DSH | `^0.4.0-rc.1` |
| Node.js | `^24.22.3 || >=26.13.1` (uses built-in `node:sqlite`) |
| Git CLI | A working `git`; configure `user.name` and `user.email` for the repository or globally before committing |
| Remote authentication | HTTPS uses the DSH credentials service or system Git credential helpers; SSH uses ssh-agent |

## Installation

Pick a target DSH profile (`<profile>` below).

**From npm:**

```sh
dsh plugin --profile <profile> add @trisetide/vicissitude-plume@0.4.2
```

**From GitHub:**

```sh
dsh plugin --profile <profile> add github:TriSeTide/dsh-vicissitude-plume
```

**Local development directory:**

```sh
dsh plugin --profile <profile> add link:/absolute/path/to/vicissitude-plume
```

After installation, both the profile `dependencies` and `dsh.profile.bundles` include this package (maintained by `dsh plugin add` or the DSH plugin manager). Reload or restart DSH when prompted. The built Web Client (`lib/client.js`) ships in the npm package, so no extra frontend build is needed.

## Configuration

The package mounts through the `elysia-vicissitude-plume` bundle row; its configuration normally needs no edits:

```yaml
- insert:
    - id: elysia-vicissitude-plume
      name: '@trisetide/vicissitude-plume'
      config:
        stateDir: !!js dshHomePath('vicissitude-plume')
```

| Field | Type | Description |
|---|---|---|
| `stateDir` | Absolute path (required) | Plugin state directory, default `dshHomePath('vicissitude-plume')`; stores repository config (including each repository's memory prompt text), credential metadata, session bindings (including both session-level switches) and workspace defaults. |

Configure repositories and credentials in **Settings → Wiki memory**:

- Repository: name, local path or remote URL, **default branch**, Git credential, auto-push after commit, and the card's **Memory prompt** text (multiline editing, with restore default).
- HTTPS credential: required username, optional Git server address, and an access token/password; SSH uses ssh-agent.
- If the remote needs a token, follow the link under the credential section to open the token guide.
- Wiki repository layout: `llm-wiki.json` (`format: "llm-wiki"`, `version: 1`), `wiki/**.md` (optional `wiki/overview.md` short index overview), optional `sources/*.json` and `raw/`, and a `.gitignore` excluding `.cache/`.

## Usage

1. Open **Settings → Wiki memory**, choose **Add repository**, fill in a name and an absolute local path or remote Git URL, choose the default branch, credential and auto-push options, then save. An empty repository is initialized with the minimal Wiki structure and a first commit.
2. Pick the Wiki from the top picker on a blank new session or the Wiki-icon menu on the right of an existing session header (or choose **Do not use a Wiki**). While a repository is selected, the bottom of the menu shows the two independent session switches **Auto-inject memory prompt** and **Auto-inject short index overview**, both on by default.
3. With a repository selected, the model can call `wiki_search`, `wiki_read`, `wiki_commit`, `wiki_history` and `wiki_lint` from its next step and receives the repository memory prompt and/or the `wiki/overview.md` short index overview according to the two switches. All five tools default to the repository default branch; pass `branch` on a tool call to target any existing local branch.
4. Click **Memory prompt** on the repository card in Settings to edit the text; **Restore default** restores the default text. To provide an overview, create or revise an active `wiki/overview.md` on the default branch with `wiki_commit` or a direct Git commit.
5. To let the model create a new branch, call `wiki_commit` with both `branch` and `createBranch: true`.
6. Open **Wiki browser** in the left sidebar to inspect any branch read-only—pages, search results, sources, history and lint. To edit, use `wiki_commit` or edit the Git repository directly.
7. After another clone or instance pushes, DSH startup automatically pulls every configured repository's default branch; a session with that repository selected also fast-forwards on the first step of its next turn; and you can click **Pull code and rebuild index** at any time in the Wiki browser (current branch) or on a Settings repository card (default branch). Calling `wiki_commit` directly performs the same remote check before committing. Successful pulls refresh the search index and prompt/overview caches.

## Data and permissions

- **Source and history**: `wiki/**.md` is the only Markdown source and Git commits hold version history; optional `wiki/overview.md` is a Git-tracked short index overview read only from the default-branch HEAD body. `llm-wiki.json` identifies the repository format; `sources/` and `raw/` hold source metadata and raw material that `wiki_commit` can write atomically with `createSource` and `rawContent`.
- **Derived cache**: each repository/branch search index under `.cache/llm-wiki/` can be deleted and rebuilt automatically. This release does not generate `log.md`, `catalog.json` or a standalone links table; links and backlinks are parsed from the target branch HEAD on demand.
- **Plugin state**: `repositories.json`, `credentials.json`, `session-bindings.json` and `workspace-defaults.json` under `stateDir` hold configuration, metadata and bindings only—never access tokens or passwords. Each repository's `prompt: { text }` lives in `repositories.json`; each Session's `repoId`, `injectMemoryPrompt` and `injectOverview` live in `session-bindings.json`; `workspace-defaults.json` stores only `repoId` and timestamps, never switches. Overview content never enters plugin state or SQLite.
- **Credentials**: HTTPS tokens/passwords live only in the DSH credentials service. SSH uses ssh-agent and stores no password. Account details in URLs are redacted from display and errors.
- **Write boundary**: only `wiki_commit` writes repositories; a commit atomically updates the target branch and never touches the worktree for a branch that is not currently checked out. `wiki_lint` and all other reading tools modify no pages.
- **Permissions**: follows DSH and local filesystem permissions; no custom role system. Sessions with no selected repository — and their subagents — hide and reject the five tools via standard `tools.restrict({ deny })`; selecting one releases this layer for the root and all subagents, while other tool-management plugins can still disable an individual tool (intersecting masks).
- **Scope**: no cross-repository search or links, automatic merge/rebase, force push or automatic identity configuration. Automatic fetch and safe fast-forward happen only at the four entry points above (startup pull, first-step `agent/pre-step`, the two manual buttons), `wiki_commit` preflight and `retrySync`, and only when local HEAD is an ancestor of remote HEAD. Diverged histories, fetch authentication/network failures, dirty/untracked worktrees, validation failures and conflicts stop and report. Apart from these Git operations, the plugin uses no extra network services, provider APIs or polling.
- **Disable or uninstall**: unregisters the five global tools, session filters, both Agent-scoped sections (memory prompt and short index overview), event/RPC handlers and UI entries; repository files, plugin state (including prompt configuration and session switches) and session bindings remain and resume after remounting.

## Development

```sh
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

- Host entry: `src/index.ts`; Host modules live under `src/repo/`, `src/session/` (including `prompt-injection.ts`), `src/wiki/` (including `overview.ts`), plus `src/service.ts`, `src/tools.ts` and `src/prompt.ts`.
- Web Client: `src/client/`. `pnpm run build` compiles the Host into `lib/`; `pnpm run bundle` emits `lib/client.js` using the bundled DSH Client build preset.
- Tests use real Git repositories, bare remotes, Cordis contexts, the real DSH ToolsService/AgentLoop and jsdom client interactions, covering multi-repository initialization, credentials, session bindings and tool availability (including child and grandchild subagents inheriting their root Session repository along parentSession, parent switch propagation and intersecting external tool masks), session-level switches (including subagent inheritance), real DSH `systemPrompt` Agent-scoped memory prompt and Git overview injection (including missing/empty/archived pages, `wiki_commit` refresh, default-branch changes, post-compaction rebuild) and disposal cleanup, default-prompt migration and validation, atomic commits/recovery, multi-branch cache and sync, first-step `agent/pre-step` fast-forward between two independent clones sharing one bare remote, DSH startup auto-pull with per-repo failure isolation, manual `pullRepo` (up-to-date cache rebuild, local-ahead left unpushed, divergence/auth rejection while still ensuring cache), commit preflight, dirty/untracked protection, busy/reload/error feedback for both **Pull code and rebuild index** buttons, the browser page and settings dialogs.

## 中文

[中文 README →](./README.md)

## License

MIT
