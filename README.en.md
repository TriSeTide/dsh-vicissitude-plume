# vicissitude-plume · Vicissitude-Plume

> **Elysium/Vicissitude-Plume** — a generic multi-repository LLM Wiki memory plugin for DSH.
> Status: **implemented** (Host + Web Client in one package; typecheck, tests, build and client bundle pass, including real DSH ToolsService/AgentLoop integration tests; live browser GUI interaction, real hosted-remote auth and real process-kill injection were NOT verified; listed in the Web profile bundle manifest; reload/restart required).

## What this plugin is

Vicissitude-Plume is a standalone DSH plugin. Users configure multiple Git-backed memory repositories, pick one repository per session, and let the model search, read, commit and lint a Markdown Wiki through five ordinary global tools. Every tool call accepts an optional `branch` argument selecting a local branch (omitted = the repository default branch); `wiki_commit` can create a branch explicitly via `createBranch: true`.

The authoritative text lives in **Git + Markdown**. SQLite is only a disposable, rebuildable derived search cache per (branch, head): the default branch keeps `<repo>/.cache/llm-wiki/search.sqlite`, other branches use `<repo>/.cache/llm-wiki/branches/<slug>-<hash>/search.sqlite`. The plugin does not create memory sessions, manage presets, expose its own per-tool switches, or depend on any other ElyH plugin.

## Use cases

- Keep several independent Wiki repositories (personal memory, work notes, project knowledge) with separate Git history, search cache and pages.
- New sessions default to no Wiki, or inherit the last selection of their workspace; the selection can be changed at any time after the session is created.
- Give the model a small, explicit interface to query, read, commit and lint the Wiki instead of injecting a whole repository into the prompt.

## Advantages

1. **Portable source**: ordinary Markdown and Git remain readable and recoverable without the plugin.
2. **Repository isolation**: a session selects at most one repository; no cross-repository search, links or summaries.
3. **Auditable writes**: `wiki_commit` is the single write entry; one change set is one Git commit with stale-revision rejection and idempotent retries.
4. **No platform coupling**: independent of Daybreak-Sentinel, Relentless-Sword and Flawless-Ego; `dsh/` is never modified.
5. **Credentials stay separate**: Git credentials are reusable entries; access tokens and passwords live only in the DSH credentials service and never in repositories, state files, logs or UI output.
6. **Per-call branch isolation**: a session picks a repository, not a fixed branch; each call can target a different local branch. Reads use that branch's HEAD snapshot; writes CAS `refs/heads/<branch>` without switching worktrees or losing dirty edits; caches and sync state are isolated per branch.

## Features

- **Settings section** (Settings → “Wiki memory”): add/edit/delete repositories; shared or independent HTTPS/SSH credential entries; connection tests; repository status (ready, default branch, current checkout, available branches, worktree changes, commits ahead, last error, recovery flag, per-branch `branchSync`); auto-push and retry sync (repository cards show `availableBranches` plus each non-default branch's sync state/error/commits-ahead, with a per-branch retry button for pending/diverged branches; the default branch keeps its existing status and retry UI); loading feedback while a repository save initializes/submits. The branch field is the **default branch** used when a tool omits `branch`. HTTPS credentials accept an optional **Git server address** (hostname or URL, e.g. github.com, normalized to `host`); saving an HTTPS credential with a host automatically calls `loginCredential`, tries the system Git credential helper (`git credential fill`) and shows “Requesting system sign-in…”. Success shows a success state and refreshes the snapshot; failure/cancel/no helper/timeout shows a readable error, keeps the credential, and opens the generic token guide. Existing https+host entries offer a “System sign-in” button to retry, and the credentials area always links to the token guide for manual fallback. Add/edit repository and credential forms open in accessible modal dialogs (`role=dialog`, `aria-modal`, title `aria-labelledby`, initial field focus, focus trap, Escape/overlay close with trigger-focus restore; closing is blocked while busy; close clears form/test state; save/test feedback stays inside the dialog).
- **Initialization and validation**: empty local directories/repositories or empty remotes get the minimal structure (`llm-wiki.json`, `.gitignore`, `wiki/index.md`) and a first commit (pushed for remotes); existing valid Wiki repositories attach directly; non-empty ordinary directories or Git repositories are rejected untouched.
- **Top session picker**: the blank new-session hero row registers `conversation.hero.options` (order 35), and existing conversations register `conversation.session.header.utilities` (order 85, left of the Daybreak-Sentinel group picker at order 90). Both render the same compact icon + label + dropdown `Menu` picker (an inline Wiki book SVG, default “Do not use a Wiki”, repository status/unavailable rows, disabled while busy, retry on failure). Nothing is registered in `conversation.input.left`, so each page has exactly one picker outside the composer. Choosing updates the session binding and workspace default immediately and takes effect from the next model step.
- **Five global tools**: `wiki_search`, `wiki_read`, `wiki_commit`, `wiki_history`, `wiki_lint`; Chinese display names are registered through optional `ctx.inject(['relentlessSword'])` → `registerToolName` (works without that plugin). Sessions without a selected repository hide and deny these tools through standard session-scoped `tools.restrict({ deny })`; selecting releases the mask without touching another tool-management plugin's switches.
- **Branch-aware tool arguments**: all five tool schemas accept optional `branch` (omitted = repository default branch; never an arbitrary revision—names are validated with `git check-ref-format refs/heads/<name>`). `wiki_search`/`wiki_read`/`wiki_history`/`wiki_lint` operate on the target branch HEAD snapshot and return `branch` (lint/list also return `availableBranches`); `wiki_read` with `revision` keeps old commit/blob semantics. `wiki_commit` adds optional `createBranch: boolean`: it requires an explicit missing `branch` and atomically creates it from the default branch HEAD (create-only `update-ref` with empty old); missing branches return `WIKI_BRANCH_NOT_FOUND` with `availableBranches`, an existing branch with `createBranch: true` returns `WIKI_BRANCH_EXISTS`, and missing branch returns `WIKI_BRANCH_REQUIRED`. Nothing is ever created automatically.
- **Commit transaction**: `wiki_commit` validates every `baseRevision`, link, alias and source, then uses the target branch's current commit (or default branch HEAD for a new branch) as parent; it builds objects/tree/commit through a temporary Git index and updates `refs/heads/<target>` with expected-old CAS (existing = read old head; new = empty old; conflicts return `WIKI_REF_CONFLICT`). Only when the target is the checked-out branch does it keep the dirty-worktree check and persist a pending(old,new) pair before `update-ref`, then safely advance the worktree with `git read-tree -m -u old new` (never a force checkout). A non-checked-out target never checks out/resets, never touches the current worktree/index and can commit while it is dirty. New commits write a `Target-Branch:` trailer and always include the target branch in the request fingerprint, so the same key cannot replay across branches after the default branch changes; legacy branch-less fingerprints are accepted only against the persisted `legacyFingerprintBranch` with normalized notes. Failures create no commit; local edits are never overwritten; checked-out conflicts/recovery return `WIKI_RECOVERY_CONFLICT` (`repairRepo` retries explicit safe reconciliation).
- **Auto push**: after a successful commit, a remote repository with `autoPush` pushes the target branch non-forcefully (`refs/heads/<branch>:refs/heads/<branch>`). Failures keep the local commit and record pending per branch (default branch keeps `sync`, others in `branchSync[branch]`; A's pending is never overwritten by B's success); retry via `retrySync(repoId, branch?)`. Non-fast-forward/diverged remotes mark only that branch `diverged` and never trigger pull/merge/rebase/force-push.
- **Search cache**: branch-isolated SQLite FTS5 trigram caches (`branch, head`): default branch keeps the legacy `.cache/llm-wiki/search.sqlite`, other branches use `.cache/llm-wiki/branches/<slug>-<hash>/search.sqlite`; missing, corrupted or stale caches are rebuilt from that branch's HEAD Markdown. Rebuild failure returns `WIKI_INDEX_DEGRADED` (index degraded), never “no memories”. `ensureFresh`, `search` and `inspectCache` are branch-aware; v1 only materialises `pages`/`page_fts`/`index_meta`; `log.md`/`catalog.json`/`links` tables are NOT implemented (links/backlinks are parsed from the target branch HEAD on demand; history comes from Git).
- **Read-only browser** (left-sidebar “Wiki browser” entry via `sidebar.panellist` + `main`, both using id `vicissitude-plume-browser`, sidebar order 32): a full-width/full-height main page with a scrollable sticky page/search list beside the reading pane on desktop and a single column on narrow screens. Its header has a read-only “View branch” dropdown (defaults to the repository default branch, lists `availableBranches`, all browse/search/read/history/lint requests carry branch). It auto-loads pages on entry/repository or branch switch with stale-response protection, clears old pages/results on branch switch, shows a clear page-selection loader, renders Markdown text through the shared `MarkdownText`, folds technical metadata, handles Enter/button searches, empty-query return to pages, and include-archived refreshes, and preserves links/backlinks/sources, old revisions/read-more/history pagination, and collapsible lint. The client talks only through Connection RPC, never reads files or SQLite directly, and does not poll (it refreshes on same-origin plugin change events and window refocus).
- **Bilingual locale**: every visible string has Chinese and English dictionaries.

## Requirements

- DSH `^0.3.0-rc.4` (developed and verified with `0.3.0-rc.4`)
- Node.js `^24.22.3 || >=26.13.1` (uses built-in `node:sqlite`; also runs on the current Node 22.20 test machine with an ExperimentalWarning)
- Git CLI (clone/fetch/push/plumbing; prefers system Git credential helpers/ssh-agent; HTTPS access tokens or passwords can be stored in the DSH credentials service from the settings page)
- Optional: an existing DSH tool-management plugin; this plugin neither depends on nor modifies it

## Installation

Add `@trisetide/vicissitude-plume` to the profile's `dependencies` and `dsh.profile.bundles`; the bundle patch is `cordis.patch.yml` with one `elysia-vicissitude-plume` row. Local development profiles use a `link:` dependency or install the package directory. Build with `pnpm install && pnpm run typecheck && pnpm test && pnpm run build && pnpm run bundle`.

## Configuration

- Plugin state lives in `dshHomePath('vicissitude-plume')` (passed via the bundle row's `stateDir`): `repositories.json`, `credentials.json`, `session-bindings.json`, `workspace-defaults.json`. None contains plaintext access tokens or passwords; a legacy `git-identity.json` is ignored and never rewritten.
- Each Wiki repository root has `llm-wiki.json` (`{ "format": "llm-wiki", "version": 1 }`), `.gitignore` (excludes `.cache/`), `wiki/**.md`, optional `sources/` and `raw/`. `.cache/` is excluded through both `.gitignore` and `.git/info/exclude`.
- Credential entries are independent of repositories; one can be shared or each repository can have its own. HTTPS credential metadata may store an optional `host` (hostname or host:port); access tokens/passwords live in DSH credential records (scope `vicissitude-plume`). The Host can use `loginCredential` to let the system Git credential helper sign in and store its returned token in DSH credentials without returning the password to the Client. SSH uses the system ssh-agent/known keys. Passwords in remote URLs are rejected; display and errors redact account info.
- HTTPS credentials require a non-empty `username` (Host validation and the Client disables saving an empty HTTPS username, with `required` and the hint “Required for HTTPS; optional for SSH.”); SSH may leave it blank. Legacy `username=null` records remain readable, but editing and saving an HTTPS credential requires filling it in.
- No fixed Git commit identity is stored, and there is no identity field or RPC. Commits use each repository's own Git configuration (`user.name` / `user.email`); push still uses the selected Git credential.

## Usage

1. Open Settings → “Wiki memory” and add/initialize one or more repositories, create credential entries as needed: for HTTPS, fill in the Git server address and optionally use the system Git sign-in after saving, or set an access token from the token guide; the save button shows initialization/saving feedback while pending.
2. Pick a repository (or the default “Do not use a Wiki”) from the Wiki icon dropdown at the top of the blank new-session page or in the existing-session header utilities. New sessions inherit the workspace's last choice.
3. Once selected, the model sees the five Wiki tools from its next step; without a selection (or when a tool-management plugin turns a tool off) they are unavailable.
4. The model can pass `branch` on any tool call (omitted = the configured default branch). Creating a branch requires `wiki_commit` with both `branch` and `createBranch: true`.
5. Open “Wiki browser” from the left sidebar and use its “View branch” dropdown for read-only inspection of any available branch. Writes happen only through `wiki_commit` from a model or by editing the Git repository directly.

## Data and permissions

- Uses DSH and local filesystem permissions; it adds no role/visibility system.
- `wiki_commit` is the only write entry and requires the calling session's bound repository. Missing repository selection, unavailable repositories, missing/invalid branches, createBranch conflicts, auth failures, version conflicts, dirty worktrees on the checked-out target, and link/alias/source errors fail with stable codes and create no partial commit (branch errors include `availableBranches` in message/details).
- `wiki_search`, `wiki_read`, `wiki_history` and `wiki_lint` are read-only; `wiki_search` may rebuild the derived cache.
- Disabling/uninstalling the plugin unregisters its five global tools, every agent's session restriction, listeners, RPC endpoints and UI registrations. Repository files, plugin state and session bindings remain and are restored on remount.

## Development

- Host entry: `src/index.ts` (`name`, `inject: ['tools']`, `Config`, `apply`).
- Host modules: `src/state.ts`, `src/repo/*`, `src/session/*`, `src/wiki/*`, `src/service.ts`, `src/tools.ts`.
- Client: `src/client/index.ts`, `api.ts`, `locales.ts`, `RepoPicker.tsx`, `WikiIcon.tsx`, `SettingsPage.tsx`, `WikiBrowserPage.tsx` (shared platform module `@deepseek-ai/dsh-client-ui-primitives` provides `Menu` / `MarkdownText`); `tsdown` uses the vendored DSH client closure-factory preset (`build/`) to emit `lib/client.js`.
- Tests (`tests/*.spec.ts`) use real Git repositories/bare remotes, real state files, real DSH ToolsService/AgentLoop (testkit) and Cordis contexts. They cover initialization, compatibility rejection, remote and local initialization while `stateDir` sits inside a parent Git worktree, keeping a local commit and pending sync when the first automatic push is rejected, credential files without access tokens or passwords, auto-push/failure/divergence, master-branch detection, automatic `.gitignore` rule, commits using repository Git configuration with a legacy `git-identity.json` ignored, pre-existing-vs-new session inheritance, real session restrictions and external-mask intersection, real execution of all five tools, Chinese tool-name registration, idempotent/conflicting/old/archived commits, crash/recovery/race without overwrite, CAS, sources and lint, cache deletion/corruption rebuild, client RPC mapping with real Connection response parsing, slot registration (hero.options + header.utilities, no input.left, matching main + sidebar ids), RepoPicker menu interactions, Wiki browser auto-load/race/search behavior, locale completeness, server-render smoke tests, and jsdom tests for the accessible token guide dialog, automatic opening, retained form input on failure, visible error code and message, and save loading states; Host tests use a temporary `GIT_CONFIG_GLOBAL` plus a fake `credential.helper` to cover `loginCredential` success, failure retention, host validation, and legacy hostless credentials without leaking secrets in snapshots. They also cover required HTTPS usernames, optional SSH usernames, and legacy null-username compatibility. The dedicated `tests/branches.spec.ts` covers default-branch fallback, non-checked-out branch read/search/history/lint/commit without touching the worktree or dirty edits, per-branch cache/sync isolation, createBranch, CAS races, per-branch retrySync, default-switch idempotency (no cross-branch replay, explicit branch replay), frozen legacy fingerprints with normalized notes, the Target-Branch trailer, and the tool-commit change event; client tests cover all five tools' `branch`/`createBranch` schema, the browser's branch dropdown and branch-carrying requests, branch-switch clearing/stale-response protection, default-change follow + explicit choice retention, HEAD loading placeholder, Settings per-branch sync/retry UI, and both locales.

```sh
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

## 中文

See [README.md](README.md).

## License

MIT
