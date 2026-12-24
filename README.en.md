# vicissitude-plume · Vicissitude-Plume

> **A multi-repository LLM Wiki memory plugin for DSH**: connect Git-backed Markdown knowledge bases to sessions so the model can search, read, commit and lint long-term memory on demand.

## What this plugin is

A standalone plugin that installs into any DSH profile. Configure one or more Git-backed Wiki repositories in Settings; after a session picks its Wiki from the top picker, the model can search, read, commit and lint pages through five ordinary tools and receives that repository's long-term memory guidance in its system prompt. You can also inspect pages, links, sources and history in the read-only browser in the left sidebar.

The authoritative text is `wiki/**.md` in the repository and the history is in Git. SQLite is only a disposable, rebuildable search cache per repository and branch. The plugin does not create memory sessions, manage presets, or depend on other ElyH plugins.

## Use cases

- **Long-term memory**: let the model write important conclusions into verifiable, revisable, linked Markdown pages instead of leaving them in chat history.
- **Several independent repositories**: keep personal memory, work notes and project knowledge in separate Git repositories. A session picks one Wiki; there is no cross-repository search or automatic merging.
- **Work across branches**: within one conversation, the model can name a target branch on each tool call, reading the main branch or committing to an experimental branch without switching the worktree.
- **Browse directly**: use the Wiki browser in the sidebar to inspect pages, search results, sources, backlinks, old versions and diffs.
- **Who it is for**: DSH users who keep personal knowledge in Git and Markdown and want an agent to maintain that Wiki.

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
- A selection takes effect from the next model step; an enabled memory prompt for that repository is injected on the same step boundary. Sessions without a selected repository do not see the five Wiki tools and receive no prompt.
- Empty repositories can be initialized to the `llm-wiki.json` layout; existing valid Wiki repositories attach directly; non-empty ordinary Git repositories are never overwritten.

### Memory prompt

- Each Wiki repository stores its own editable **memory prompt** and enable switch. It is enabled by default with the built-in “Wiki long-term memory” text; old state without this field loads with those defaults. Stored prompts that are blank while enabled or exceed the length limit fall back to the default text, while disabled custom or empty text within the limit is preserved.
- A **Memory prompt** button sits to the right of **Delete** on every repository card in Settings. Its dialog allows enabling or disabling, multiline editing, restoring the default, saving and cancelling; the host rejects blank text while enabled and enforces a length limit.
- Only while a Session selects that repository **and** the prompt is enabled is the text injected into the system prompt through DSH's official `systemPrompt` Agent-scoped section. Unselected sessions, disabled prompts and disposed plugins inject nothing. The prompt is never written into a repository, sent as a user message or routed through `agent.inject`. It applies at session start (including new sessions inheriting a workspace selection), and DSH rebuilds the system head from the active section after context compaction, so the prompt remains present.
- After editing text/switch or changing the selected repository, the next model step uses the new selection for both prompt assembly and tool gating: another repository replaces the text, and **Do not use a Wiki** withdraws the prompt and hides the five tools.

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
- `wiki_commit` accepts at most 200 operations per call (page operations and `createSource` combined). `createSource` writes `sources/<sourceId>.json` and an optional `raw/` snapshot from `record` and `rawContent` in the same commit; existing source IDs and raw paths are immutable, and `sourceRefs` can refer to a source created in the same batch.
- Missing or invalid branch names produce an error with the available branch list.

### Read-only Wiki browser

- **Wiki browser** in the left sidebar is a full-width main page: a page/search-result list beside a Markdown reading pane on desktop, collapsing to one column on narrow screens.
- The **View branch** dropdown lets you read any local branch; browsing, search, reading, history and lint follow the selected branch.
- It supports search, including archived pages, links and backlinks, raw sources, old versions, read-more paging, history pagination and lint results.
- The browser is read-only. Writes happen only through the model's `wiki_commit` or by editing the Git repository directly.

### Settings, credentials and sync

- Each repository card shows its default branch, current checkout, available branches, worktree state, pending commits, and per-branch sync state and latest error.
- Auto-push after commit is optional; pushes always use the repository's selected Git credential and are never forced. A diverged remote is marked on that branch and stops there—no automatic pull, merge, rebase or force push.
- HTTPS credentials take a required username and an optional Git server address. Saving a hosted HTTPS credential attempts a system Git credential-helper sign-in window; if there is no window or it fails, the interface links to the generic Token guide for setting an access token manually.
- Modal forms show busy/initializing feedback, retain input on error, allow connection tests, and restore focus when closed.
- No fixed Git commit identity is stored. Commit author and committer come from each repository's own Git configuration (`user.name` / `user.email`).

## Requirements

| Dependency | Version or note |
|---|---|
| DSH | `^0.3.0-rc.4` |
| Node.js | `^24.22.3 || >=26.13.1` (uses built-in `node:sqlite`) |
| Git CLI | A working `git`; configure `user.name` and `user.email` for the repository or globally before committing |
| Remote authentication | HTTPS uses the DSH credentials service or system Git credential helpers; SSH uses ssh-agent |

## Installation

Pick a target DSH profile (`<profile>` below).

**From npm:**

```sh
dsh plugin --profile <profile> add @trisetide/vicissitude-plume@0.2.2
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
| `stateDir` | Absolute path (required) | Plugin state directory, default `dshHomePath('vicissitude-plume')`; stores repository config (including each repository's memory prompt), credential metadata, session bindings and workspace defaults. |

Configure repositories and credentials in **Settings → Wiki memory**:

- Repository: name, local path or remote URL, **default branch**, Git credential, auto-push after commit, and the card's **Memory prompt** configuration (enable switch and multiline text, with restore default).
- HTTPS credential: required username, optional Git server address, and an access token/password; SSH uses ssh-agent.
- If the remote needs a token, follow the link under the credential section to open the token guide.
- Wiki repository layout: `llm-wiki.json` (`format: "llm-wiki"`, `version: 1`), `wiki/**.md`, optional `sources/*.json` and `raw/`, and a `.gitignore` excluding `.cache/`.

## Usage

1. Open **Settings → Wiki memory**, choose **Add repository**, fill in a name and an absolute local path or remote Git URL, choose the default branch, credential and auto-push options, then save. An empty repository is initialized with the minimal Wiki structure and a first commit.
2. Pick the Wiki from the top picker on a blank new session or the Wiki-icon menu on the right of an existing session header (or choose **Do not use a Wiki**).
3. With a repository selected, the model can call `wiki_search`, `wiki_read`, `wiki_commit`, `wiki_history` and `wiki_lint` from its next step and receives that repository's enabled memory prompt in its system prompt. All five default to the repository default branch; pass `branch` on a tool call to target any existing local branch.
4. Click **Memory prompt** on the repository card in Settings to edit the text or turn it off; **Restore default** re-enables the prompt and restores the default text. Sessions selecting that repository see saved changes from a later step.
5. To let the model create a new branch, call `wiki_commit` with both `branch` and `createBranch: true`.
6. Open **Wiki browser** in the left sidebar to inspect any branch read-only—pages, search results, sources, history and lint. To edit, use `wiki_commit` or edit the Git repository directly.

## Data and permissions

- **Source and history**: `wiki/**.md` is the only Markdown source and Git commits hold version history. `llm-wiki.json` identifies the repository format; `sources/` and `raw/` hold source metadata and raw material that `wiki_commit` can write atomically with `createSource` and `rawContent`.
- **Derived cache**: each repository/branch search index under `.cache/llm-wiki/` can be deleted and rebuilt automatically. This release does not generate `log.md`, `catalog.json` or a standalone links table; links and backlinks are parsed from the target branch HEAD on demand.
- **Plugin state**: `repositories.json`, `credentials.json`, `session-bindings.json` and `workspace-defaults.json` under `stateDir` hold configuration, metadata and bindings only—never access tokens or passwords. Each repository's `prompt: { enabled, text }` lives in `repositories.json`; it is never written into the Wiki repository.
- **Credentials**: HTTPS tokens/passwords live only in the DSH credentials service. SSH uses ssh-agent and stores no password. Account details in URLs are redacted from display and errors.
- **Write boundary**: only `wiki_commit` writes repositories; a commit atomically updates the target branch and never touches the worktree for a branch that is not currently checked out. `wiki_lint` and all other reading tools modify no pages.
- **Permissions**: follows DSH and local filesystem permissions; no custom role system. Sessions with no selected repository hide and reject the five tools via the standard session tool filter without changing other plugins' per-tool switches.
- **Scope**: no cross-repository search or links, automatic pull/merge/rebase, force push or automatic identity configuration. Diverged remotes, validation failures and conflicts stop and report. Apart from auto-push after commit and the Git operations described here, the plugin uses no extra network services or polling.
- **Disable or uninstall**: unregisters the five global tools, session filters, every live Agent's memory-prompt section, event/RPC handlers and UI entries; repository files, plugin state (including prompt configuration) and session bindings remain and resume after remounting.

## Development

```sh
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

- Host entry: `src/index.ts`; Host modules live under `src/repo/`, `src/session/` (including `prompt-injection.ts`), `src/wiki/`, plus `src/service.ts`, `src/tools.ts` and `src/prompt.ts`.
- Web Client: `src/client/`. `pnpm run build` compiles the Host into `lib/`; `pnpm run bundle` emits `lib/client.js` using the bundled DSH Client build preset.
- Tests use real Git repositories, bare remotes, Cordis contexts, the real DSH ToolsService/AgentLoop and jsdom client interactions, covering multi-repository initialization, credentials, session bindings and tool availability, real DSH `systemPrompt` Agent-scoped injection and disposal cleanup, default-prompt migration and validation, atomic commits/recovery, multi-branch cache and sync, the browser page and settings dialogs.

## 中文

[中文 README →](./README.md)

## License

MIT
