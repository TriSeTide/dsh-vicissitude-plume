# vicissitude-plume · Vicissitude Plume

> **Elysium/Vicissitude-Plume** — a generic multi-repository LLM Wiki memory plugin for DSH.
> Status: **planned; repository initialized, not implemented**. There are no model tools, UI, or storage behavior yet. Do not install or mount this package in a running profile.

## What this plugin is

Vicissitude-Plume is a standalone plugin that can be installed in any DSH profile. Users configure multiple Git memory repositories, choose one for each session, and let the model use five tools to search, read, commit, and lint a Markdown wiki in that session.

Git + Markdown in each repository is the sole authority. SQLite is only a rebuildable search cache under `.cache/llm-wiki/`. The plugin does not create memory sessions, manage session presets, or provide per-tool switches; those remain with DSH and the user's existing tool-management plugin.

Design documents live in the ElyH repository:
- [Requirements (zh)](https://github.com/TriSeTide/Elysium-Harness/blob/master/docs/architecture/llm-wiki/REQUIREMENTS.zh.md)
- [Development (zh)](https://github.com/TriSeTide/Elysium-Harness/blob/master/docs/architecture/llm-wiki/DEVELOPMENT.zh.md)
- [Plugin contract (zh)](https://github.com/TriSeTide/Elysium-Harness/blob/master/docs/plugins/vicissitude-plume.zh.md)

## Use cases

1. Keep multiple independent wikis (personal memory, work notes, project knowledge).
2. Let a new session inherit the workspace's last selection and change it at any time.
3. Give the model a small, explicit memory interface instead of stuffing a whole wiki into the prompt.
4. Keep human-readable Markdown and Git history as the source of truth, with optional SQLite acceleration.

## Advantages

1. **Portable original text**: plain Markdown and standard Git, readable and recoverable without the plugin.
2. **Repository isolation**: independent Git history and caches; one session binds to one wiki, with no cross-repository recall.
3. **Verifiable writes**: `wiki_commit` is the only write entry; one changeset is one Git commit with stale-version rejection and idempotent retries.
4. **Session-level selection**: choose at session creation or later; workspace inheritance is explicit and persistent.
5. **Platform-agnostic**: no dependency on other ElyH plugins; an installed tool manager still controls per-tool availability unchanged.

## Features

These are planned; **none is implemented yet**.

- Settings page: multiple wiki repositories, shared or separate Git credentials, connection tests, initialization and sync status.
- Repository bootstrap: initialize empty local or remote repositories with `llm-wiki.json`, `.gitignore`, a minimal `wiki/index.md`, and a first commit; accept existing valid wikis; refuse ordinary non-empty Git repositories.
- Session binding: the same repository picker in the new-session area and inside the session; default no selection; inherit the workspace's last changed selection; switch takes effect next model step.
- Five model tools: `wiki_search`, `wiki_read`, `wiki_commit`, `wiki_history`, `wiki_lint`.
- Commits: one changeset = one Git commit; stale `baseRevision` rejects the whole batch; idempotent retries; auto-push failures keep the local commit and show pending sync.
- Search: per-repository SQLite FTS cache, fully rebuildable from Markdown at `HEAD`.
- Read-only browser: search, page view, links/sources, version diff, lint findings.

## Requirements

- DSH: `^0.3.0-rc.4`
- Node.js: `^24.22.3 || >=26.13.1`
- Git CLI (clone/commit/push; authentication prefers the system credential helper or keychain)
- Optional: an existing DSH tool-management plugin (not required and not modified by this plugin)

## Installation

**Not installable yet**: this repository contains design docs and a placeholder scaffold only.

After implementation and release, the planned installation is to add `@trisetide/vicissitude-plume` to the DSH profile's `dependencies` and `dsh.profile.bundles`. Do not mount it in a running profile before implementation.

## Configuration

Planned settings page ("Wiki memory"): multiple repositories (name, local path or remote URL, branch, credential, auto-push), reusable Git credential entries, commit identity (name and email), and the per-session repository picker.

Secrets are never stored in repositories or plain config. They use the DSH credential service, system credential helper, or keychain.

## Usage

Target flow: add and initialize a repository → choose it at session creation (or inherit the workspace choice) → the model uses the five tools; change the choice later in the same session. Sessions with no selection do not get these tools. A tool-management plugin still applies its own switches.

## Data and permissions

- Each wiki is its own Git repository: `wiki/**.md`, `sources/`, `raw/`, `llm-wiki.json`, `.git/`.
- `.cache/llm-wiki/search.sqlite` is derived, Git-ignored, and rebuildable.
- The plugin adds no role or visibility system; local DSH and filesystem permissions apply.
- Credentials and tokens live only in host credential storage or the system keychain, never in logs.

## Development

This is a standalone ElyH submodule repository. `package.json`, `cordis.patch.yml`, `tsconfig*.json`, and README files form the initial scaffold. Future work must follow the [ElyH plugin specification](https://github.com/TriSeTide/Elysium-Harness/blob/master/docs/architecture/elyh-plugin-spec.zh.md).

```sh
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
```

The current tests only prove that the placeholder host plugin loads and disposes; they do not prove any feature works.

## 中文

See [README.md](README.md).

## License

MIT
