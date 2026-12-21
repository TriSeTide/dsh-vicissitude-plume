# vicissitude-plume · 渡尘之羽

> **Elysium/Vicissitude-Plume** — 泛用 DSH 多仓库 LLM Wiki 记忆插件。
> 状态：**规划中，仓库已初始化，功能尚未实现**。当前没有模型工具、UI 或存储实现，不可安装，也未挂载任何 profile。

## 这个插件是什么

Vicissitude-Plume（渡尘之羽）是一个可以直接安装进任意 DSH profile 的独立插件。它让用户配置多个 Git 记忆仓库，为每个会话选择其中一个，并在该会话里用五个模型工具搜索、阅读、提交和检查 Markdown Wiki。

记忆原文以 **Git + Markdown** 为唯一权威；SQLite 只保存每个仓库 `.cache/llm-wiki/` 中可删除、可重建的搜索缓存。插件不创建记忆 Session、不管理 Session 预设，也不提供自己的逐项工具开关——这些由 DSH 和用户已有的工具管理插件负责。

设计文档在 ElyH 主仓库：
- [需求文档](https://github.com/TriSeTide/Elysium-Harness/blob/master/docs/architecture/llm-wiki/REQUIREMENTS.zh.md)
- [开发文档](https://github.com/TriSeTide/Elysium-Harness/blob/master/docs/architecture/llm-wiki/DEVELOPMENT.zh.md)
- [插件契约](https://github.com/TriSeTide/Elysium-Harness/blob/master/docs/plugins/vicissitude-plume.zh.md)

## 用途

适合希望让 DSH 维护可读、可版本化、可回查的个人或项目 Wiki 的用户：

1. 同时维护多个互相独立的 Wiki 仓库，例如个人记忆、工作笔记和项目知识库。
2. 新建会话时继承当前工作区上次选择，也可以随时切换到别的仓库。
3. 让模型通过少量清晰接口查询、读取、提交和检查 Wiki，而不是把整库塞进提示词。
4. 用 Git 历史保存修订，用 Markdown 保存人可读的原文，用可选 SQLite 缓存加快搜索。

## 优势

1. **原文可带走**：标准 Markdown 与 Git 仓库，不依赖插件也可阅读和恢复。
2. **多仓库隔离**：每个仓库独立 Git 历史、搜索缓存和绑定；一个会话只选一个仓库，不跨库串记忆。
3. **可核对的写入**：唯一写入口 `wiki_commit`；一个变更集是一个 Git commit，支持冲突拒绝与幂等重试。
4. **会话级选择**：新会话可从下拉框选库并继承工作区上次选择；创建后仍可修改。
5. **不绑平台**：泛用 DSH 插件，不依赖 ElyH 的其它插件；有工具管理插件时仍由它控制逐项开关。

## 功能

（以下均为设计目标；**尚未实现**。）

- 设置页：多个 Wiki 仓库、共享或独立 Git 凭据、连接测试、初始化与同步状态。
- 仓库初始化：本地或远程空仓库建立 `llm-wiki.json`、`.gitignore`、最小 `wiki/index.md` 并做第一次 commit；已有的合法 Wiki 直接接入；非空普通 Git 仓库拒绝自动初始化。
- 会话选库：新建会话页和会话内共用下拉框；默认“不使用”；同一工作区继承上次改变过的选择；切换在下一模型步骤生效。
- 五个模型工具：`wiki_search`、`wiki_read`、`wiki_commit`、`wiki_history`、`wiki_lint`。
- 提交：一次提交一个 Git commit，`baseRevision` 过期整批拒绝，幂等重试；自动 push，失败保留本地 commit 并显示待同步。
- 搜索：每仓库独立 SQLite FTS 缓存，可从 `HEAD` 的 Markdown 完整重建。
- 只读浏览页：搜索、读页、链接与来源、版本 diff、lint 结果。

## 环境要求

- DSH：`^0.3.0-rc.4`
- Node.js：`^24.22.3 || >=26.13.1`
- Git CLI（包含 clone/commit/push；认证优先使用系统凭据助手或 keychain）
- 可选：已有的 DSH 工具管理插件；本插件不依赖它，也不修改它的行为

## 安装

**当前不可安装**：仓库只包含设计文档与占位脚手架，尚未实现功能。

实现并发布后，计划支持把 `@trisetide/vicissitude-plume` 加入 DSH profile 的 `dependencies` 与 `dsh.profile.bundles`，并添加入口；不要在实现完成前把它加入运行 profile。

## 配置

计划在 DSH 设置页的“Wiki 记忆”页面配置：

- 多个 Wiki 仓库：名称、本地路径或远程 Git URL、分支、凭据、自动 push。
- Git 凭据条目：可被多个仓库共享，也可各仓库独立。
- Git 提交身份：作者名与邮箱。
- 会话仓库下拉：新建会话页与会话内；选项包含“不使用”和各仓库。

秘密不写入仓库或配置文件，使用 DSH 凭据服务、系统凭据助手或 keychain。

## 使用

目标流程：添加并初始化一个仓库 → 新建会话时选择它（或继承工作区选择）→ 模型通过五个工具使用；会话内可随时换库。未选库的会话不会获得这五个工具；工具管理插件仍可按其原有规则关闭或打开。

## 数据与权限

- 每个 Wiki 是独立 Git 仓库：`wiki/**.md`、`sources/`、`raw/`、`llm-wiki.json`、`.git/`。
- 每仓库的 `.cache/llm-wiki/search.sqlite` 是派生缓存，已忽略、可删除重建。
- 生成内容仍在本机 DSH 与文件权限内；插件不另设角色/可见性系统。
- 凭据与 token 只保存在宿主凭据存储或系统 keychain，不进入日志。

## 开发

这是独立的 ElyH 子模块仓库。根目录的 `README.md`/`README.en.md`、`package.json`、`cordis.patch.yml` 和 `tsconfig*.json` 是初始脚手架；功能实现必须按主仓库的 [ElyH 插件开发规范](https://github.com/TriSeTide/Elysium-Harness/blob/master/docs/architecture/elyh-plugin-spec.zh.md) 完成。

```sh
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
```

当前测试只验证占位 Host 插件可以加载和卸载，不代表功能已完成。

## English

See [README.en.md](README.en.md).

## License

MIT
