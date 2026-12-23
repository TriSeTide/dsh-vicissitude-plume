# vicissitude-plume · 渡尘之羽

> **Elysium/Vicissitude-Plume** — 泛用 DSH 多仓库 LLM Wiki 记忆插件。
> 状态：**已实现**（Host + Web Client 同包；`typecheck`、测试、构建与 Client bundle 通过，含真实 DSH ToolsService/AgentLoop 集成测试；未做真实浏览器 GUI 交互、真实托管远程认证与真实进程 kill 注入验收；已加入 Web profile 的 bundle 清单，需重载/重启）。

## 这个插件是什么

Vicissitude-Plume（渡尘之羽）是一个独立可安装的 DSH 插件：用户配置多个 Git 记忆仓库，为每个会话选择其中一个仓库，并通过五个普通全局模型工具搜索、阅读、提交和检查 Markdown Wiki。五个工具每次调用都可用可选 `branch` 参数选择目标本地分支（省略用仓库默认分支）；`wiki_commit` 可用 `createBranch: true` 显式新建分支。

记忆原文以 **Git + Markdown** 为唯一权威；SQLite 只保存在每个 (branch, head) 的可删除、可重建派生搜索缓存中（默认分支沿用 `.cache/llm-wiki/search.sqlite`，其它分支在 `.cache/llm-wiki/branches/<slug>-<hash>/search.sqlite`）。插件不创建记忆 Session、不管理预设、不提供自己的逐项工具开关，也不依赖任何其它 ElyH 插件。

## 用途

- 同时维护多个互相独立的 Wiki 仓库（个人记忆、工作笔记、项目知识库等），每个仓库有独立的 Git 历史、搜索缓存与页面集合。
- 新会话默认“不使用”，也可在下拉框选择仓库；同一工作区的下一次选择会被该工作区的新会话继承，会话创建后仍可随时修改。
- 让模型通过五个清晰接口查询、读取、提交和检查 Wiki，而不是把整库塞进提示词。

## 优势

1. **原文可带走**：标准 Markdown 与 Git 仓库，不依赖插件也能阅读、回退和恢复。
2. **多仓库隔离**：一个会话最多选一个仓库；没有跨库搜索、跨库链接或自动汇总。
3. **可核对的写入**：唯一写入口 `wiki_commit`，一个变更集对应一个 Git commit；支持冲突拒绝与幂等重试。
4. **不绑平台**：不依赖 Daybreak-Sentinel、Relentless-Sword、Flawless-Ego，也不修改 `dsh/`。
5. **凭据分离**：Git 凭据是可被多个仓库复用的独立条目；访问令牌与密码只保存在 DSH 凭据服务，不进入仓库、状态文件、日志或界面回显。
6. **多分支按调用隔离**：会话只选仓库，不锁死分支；每次工具调用可读/写不同本地 branch，读按目标 branch HEAD 快照，写对 `refs/heads/<branch>` CAS，不 switch worktree、不丢 dirty；缓存与同步状态按 branch 隔离。

## 功能

- **设置页**（Settings 中的 “Wiki 记忆”）：添加/编辑/删除多个 Wiki 仓库、共享或独立的 HTTPS/SSH 凭据条目、连接测试、仓库状态（是否就绪、默认分支、当前检出分支、可用分支、工作区是否有改动、待推送提交数、最近错误、恢复标记、per-branch `branchSync`）、自动 push 与重试同步（仓库卡片显示 `availableBranches` 与每个非默认分支的同步状态/错误/待推送数；`pending`/`diverged` 分支有按该 branch 调用的重试按钮；默认分支原有状态与重试入口不变）；仓库表单中的分支字段语义是**默认分支**（省略工具 branch 时使用），仓库保存时显示保存中/正在初始化并保存的加载反馈。HTTPS 凭据可填可选的 **Git 服务器地址**（域名或 URL，例如 github.com，归一化保存为 host）；新增带 host 的 HTTPS 凭据后自动调用 `loginCredential`，用系统 Git 凭据助手（`git credential fill`）尝试登录并显示“正在请求系统登录…”；成功显示成功状态并刷新快照，失败/取消/无 helper/超时显示可读错误、保留凭据并自动打开通用 Token 教程。已有 https+host 条目有“系统登录”按钮可重新触发；凭据区始终提供 Token 教程链接（无系统登录弹窗时按教程手动填入）。 添加/编辑仓库与凭据都通过可访问的弹窗表单（`role=dialog`、`aria-modal`、标题 `aria-labelledby`、首字段聚焦、Tab 焦点陷阱、Escape/遮罩关闭并还原触发按钮焦点；busy 时不可关闭；关闭清空表单与测试结果；保存/测试反馈在弹窗内显示）。
- **初始化与校验**：本地空目录/空仓库或远程空仓库创建最小结构（`llm-wiki.json`、`.gitignore`、`wiki/index.md`）并做第一次 commit（远程会 push）；已有合法 Wiki 仓库直接接入；非空普通目录或普通 Git 仓库拒绝自动初始化且不修改它们。
- **顶部会话选库**：空白新会话页顶部选项行注册 `conversation.hero.options`（order 35），已有会话标题栏右侧注册 `conversation.session.header.utilities`（order 85，位于 Daybreak-Sentinel 群组选择器 order 90 左侧）。两处渲染同一 compact 的图标+文字+下拉 `Menu` 选择器（Wiki 书本 inline SVG，默认“不使用 Wiki”，显示仓库状态/不可用项，busy 禁用，失败可重试）；不注册 `conversation.input.left`，因此每页恰好一个入口且不占输入框。选择即时写入会话绑定和工作区最近选择，下一步模型步骤生效。
- **五个全局工具**：`wiki_search`、`wiki_read`、`wiki_commit`、`wiki_history`、`wiki_lint`，中文显示名通过可选 `ctx.inject(['relentlessSword'])` → `registerToolName` 注册（无该插件时也能工作）。未选库的会话由插件通过标准会话级 `tools.restrict({ deny })` 隐藏并拒绝这五个工具；选库后释放该过滤，不覆盖工具管理插件自己的开关。
- **多分支工具参数**：5 个工具 schema 都有可选 `branch`（省略用仓库默认分支）；`wiki_search`/`wiki_read`/`wiki_history`/`wiki_lint` 在目标 branch 的 HEAD 快照上读/搜/历史/检查并返回 `branch`（lint/列表还返回 `availableBranches`）；`wiki_commit` 增加可选 `createBranch: boolean`：必须显式给一个不存在的 `branch`，从默认分支 HEAD 用空 old 的 `update-ref` 原子创建并提交；目标不存在且未创建返回带 `availableBranches` 的 `WIKI_BRANCH_NOT_FOUND`，已存在却 createBranch 返回 `WIKI_BRANCH_EXISTS`，缺 branch 返回 `WIKI_BRANCH_REQUIRED`。branch 一律用 `git check-ref-format refs/heads/<name>` 校验，不接受任意 rev。
- **提交事务**：`wiki_commit` 校验全部页面 `baseRevision`、链接、别名与来源后，以目标 branch 当前 commit（新分支=默认分支 HEAD）为父，在临时 Git index/tree/commit 对象上生成提交，并对 `refs/heads/<target>` 做 expected-old CAS（已有=读取到的 old head，新建=空 old；失败报 `WIKI_REF_CONFLICT`）。目标 branch 是当前 checked-out 分支时沿用 worktree clean 检查，在 update-ref 前持久化 pending(old,new) 对，之后只用 `git read-tree -m -u old new` 安全推进工作区（绝不 force checkout）；目标不是 checked-out 分支时不 checkout/reset、不碰当前 worktree/index，dirty 也可独立提交。新提交写 `Target-Branch:` trailer，幂等指纹固定包含目标 branch（默认分支切换后跨 branch 同 key 不重放）；旧版无 branch 指纹只在 state 持久化 `legacyFingerprintBranch` 匹配且 note 归一化后匹配时兼容。失败不产生 commit；本地用户改动永远不被覆盖，checked-out 冲突/recovery 返回 `WIKI_RECOVERY_CONFLICT`（可用 `repairRepo` 显式重试）。
- **自动 push**：提交成功后若仓库有远程且开启 `autoPush`，按目标 branch 自动非强制 push（`refs/heads/<branch>:refs/heads/<branch>`）；失败保留本地 commit 并按 branch 显示待同步（默认分支沿用 `sync`，其它 `branchSync[branch]`，A 的 pending 不被 B 成功覆盖）；按 branch `retrySync(repoId, branch?)` 重试；远程分支分叉/非快进只标记该 branch diverged，不自动 pull/merge/rebase，也不 force push。
- **搜索缓存**：按 (branch, head) 隔离的 SQLite FTS5 trigram 缓存：默认分支 `.cache/llm-wiki/search.sqlite`（兼容旧路径），其它 branch 在 `.cache/llm-wiki/branches/<slug>-<hash>/search.sqlite`；缓存缺失、损坏或落后于目标 branch HEAD 时从该 branch 的 HEAD Markdown 重建；重建失败返回 `WIKI_INDEX_DEGRADED`（index degraded），绝不当作“没有记忆”。`ensureFresh`、`search`、`inspectCache` 均 branch-aware；v1 只物化 `pages`/`page_fts`/`index_meta`，**未实现** `log.md`/`catalog.json`/`links` 表（链接/反链按需从目标 branch HEAD 解析，历史来自 Git）。
- **只读浏览页**（左侧栏 “Wiki 浏览”入口，`sidebar.panellist` + `main`，id 同为 `vicissitude-plume-browser`，order 32）：全宽/全高 main 页面，桌面为可滚动/粘性页面与搜索结果列表 + 右侧阅读区，窄屏单列。头部提供只读“查看分支”下拉（默认仓库默认分支、列出 `availableBranches`；请求都带 branch）；首次进入/切换仓库或分支自动加载页面并处理请求竞态，选中页面有明确加载态且旧响应不会覆盖新选择，切分支会清空旧页面/旧搜索结果。正文由共享 `MarkdownText` 渲染，技术元数据折叠；搜索 Enter/按钮、无 query 返回页面、含归档切换会刷新当前列表/结果，链接/反链/来源、旧版/续读/历史分页与可折叠 lint 保留。Client 只经 Connection RPC 访问 Host，不直接读取文件或 SQLite，也不轮询（只在本插件写入后的事件以及窗口重新聚焦时刷新）。
- **中英 locale**：全部界面文案提供中文与英文词典。

## 环境要求

- DSH `^0.3.0-rc.4`（开发/验证使用 `0.3.0-rc.4`）
- Node.js `^24.22.3 || >=26.13.1`（使用内置 `node:sqlite`；在当前 Node 22.20 测试环境也可运行，但会输出 ExperimentalWarning）
- Git CLI（支持 clone/fetch/push/plumbing；认证优先使用系统 Git 凭据助手/ssh-agent，设置页为 HTTPS 提供保存在 DSH 凭据服务里的访问令牌/密码）
- 可选：已有 DSH 工具管理插件；本插件不依赖它，也不修改它的数据或行为

## 安装

标准 npm/GitHub 安装：将 `@trisetide/vicissitude-plume` 加入 DSH profile 的 `dependencies` 和 `dsh.profile.bundles`，bundle patch 见本包 `cordis.patch.yml`（一行 `elysia-vicissitude-plume`）。本地开发 profile 使用 `link:` 依赖或直接安装目录。

依赖与构建：`pnpm install && pnpm run typecheck && pnpm test && pnpm run build && pnpm run bundle`。`lib/` 与 `pnpm-lock.yaml` 随仓库提交。

## 配置

- 插件自带状态位于 `dshHomePath('vicissitude-plume')`（通过 bundle 配置 `stateDir` 传入）：`repositories.json`、`credentials.json`、`session-bindings.json`、`workspace-defaults.json`。这些文件都不含明文访问令牌或密码；遗留的 `git-identity.json` 不读取、不改写。
- 每个 Wiki 仓库根目录包含 `llm-wiki.json`（`{ "format": "llm-wiki", "version": 1 }`）、`.gitignore`（排除 `.cache/`）、`wiki/**.md`、可选 `sources/` 与 `raw/`；`.cache/` 通过 `.gitignore` 与 `.git/info/exclude` 排除。
- 凭据条目不区分仓库绑定；一个条目可被多个仓库引用，也可各自独立。HTTPS 凭据元数据可保存可选的 `host`（域名或 host:port）；访问令牌/密码通过 DSH credential record（scope `vicissitude-plume`）保存，宿主可通过 `loginCredential` 让系统 Git 凭据助手登录并把返回的令牌写入 DSH 凭据服务，不向 Client 返回密码。SSH 使用系统 ssh-agent/known keys。远程 URL 中禁止写密码，显示和错误信息会脱敏账号段。
- HTTPS 凭据的 `username` 必填（Host 校验与 Client 表单禁用空用户名保存，表单显示 required 与“HTTPS 必填；SSH 可留空。”提示）；SSH 可留空。旧数据的 `username=null` 仍可读取和显示，但编辑 HTTPS 重新保存时需补用户名。
- 不保存固定的 Git 提交身份，也没有身份字段或 RPC；提交作者/提交者使用仓库自身的 Git 配置（`user.name` / `user.email`），push 仍使用所选 Git 凭据。

## 使用

1. 打开 DSH Settings → “Wiki 记忆”，添加并初始化一个或多个 Wiki 仓库（本地路径或远程 URL），按需创建凭据条目：HTTPS 可填 Git 服务器地址，保存后尝试系统 Git 登录；也可按 Token 教程设置访问令牌。初始化/保存期间按钮显示保存中反馈。
2. 在空白新会话页顶部选项行或已有会话标题栏右侧的 Wiki 图标下拉菜单中选择仓库（默认“不使用 Wiki”）。新会话默认继承同一工作区的上次选择。
3. 选库后，模型在下一步模型步骤获得五个 Wiki 工具；未选库或工具管理插件关闭某工具时，该工具不可用。
4. 模型调用工具时可用 `branch` 选择仓库的任一本地分支，省略则使用设置中的默认分支；创建新分支必须 `wiki_commit` 同时传 `branch` 与 `createBranch: true`。
5. 需要查看记忆时打开左侧栏的 “Wiki 浏览”，可用页面头部的“查看分支”下拉只读浏览任意可用分支。此页只读，编辑只能由模型经 `wiki_commit` 或用户直接编辑 Git 仓库完成。

## 数据与权限

- 权限沿用本机 DSH 与文件系统权限，不建立插件自己的角色/可见性系统。
- `wiki_commit` 是唯一写入口，需要调用会话绑定仓库；未选仓库、仓库不可用、目标分支不存在/非法、createBranch 冲突、凭据失败、版本冲突、checked-out 目标工作区脏、链接/别名/来源错误都会返回稳定错误码且不产生部分提交（branch 错误消息/details 带 availableBranches）。
- `wiki_search`/`wiki_read`/`wiki_history`/`wiki_lint` 只读；其中 `wiki_search` 可重建派生缓存。
- 卸载/禁用插件会注销五个全局工具、每个 Agent 的会话过滤、监听器、RPC 与 UI 注册；仓库文件、插件状态和会话绑定保留。重新加载后恢复。

## 开发

- Host 入口：`src/index.ts`（`name`、`inject: ['tools']`、`Config`、`apply`）。
- Host 模块：`src/state.ts`、`src/repo/*`、`src/session/*`、`src/wiki/*`、`src/service.ts`、`src/tools.ts`。
- Client：`src/client/index.ts`、`api.ts`、`locales.ts`、`RepoPicker.tsx`、`WikiIcon.tsx`、`SettingsPage.tsx`、`WikiBrowserPage.tsx`（共享平台模块 `@deepseek-ai/dsh-client-ui-primitives` 的 `Menu` / `MarkdownText`）；`tsdown` 使用随包的 DSH Client closure factory 预设（`build/`）产出 `lib/client.js`。
- 测试：`tests/*.spec.ts` 使用真实 Git 仓库/裸远程仓库、真实状态文件、真实 DSH ToolsService/AgentLoop（testkit）与 Cordis Context；覆盖初始化、拒绝兼容性、`stateDir` 位于父 Git 工作树时的远程/本地初始化、首次自动 push 被拒后保留本地提交并标记待同步、凭据不落盘、自动 push/失败/分叉、master 分支识别、自动补 `.gitignore`、提交使用仓库 Git 配置且忽略 legacy `git-identity.json`、旧会话不继承与新会话继承、真实会话限制/外部 mask 交集、真实执行全部 5 个工具、工具中文名接入、提交幂等/冲突/旧版/归档恢复、update-ref 前后崩溃/recovery/竞态不覆盖、CAS、来源与 lint、缓存删除/损坏重建、Client RPC 映射与真实 Connection 响应解析、槽位注册（hero.options + header.utilities、无 input.left、main + sidebar 同 id）、RepoPicker 菜单交互、Wiki 浏览自动加载/竞态/搜索、locale 完整性、服务端渲染冒烟、jsdom 无障碍教程弹窗/自动打开/表单失败保留输入与错误码消息展示；Host 用临时 `GIT_CONFIG_GLOBAL` 与 fake `credential.helper` 测试 `loginCredential` 的成功保存、失败保留、host 校验和旧凭据无 host 兼容，快照不泄密。 另覆盖 HTTPS username 必填、SSH 可空与旧 username=null 兼容。多分支专项 `tests/branches.spec.ts` 覆盖默认 branch 回退、非 checked-out 分支读写不碰 worktree/dirty、按 branch 缓存与同步隔离、createBranch、CAS 并发、按 branch retrySync、默认分支切换后的跨 branch 同 key 拒绝与显式原 branch 重放、legacy 无 branch 指纹冻结分支与归一化 note、Target-Branch trailer、toolCommit change 事件；Client 测试覆盖 5 工具 branch/createBranch schema、浏览页查看分支下拉与全请求 branch、切分支清结果/防旧响应、默认分支跟随/显式选择保留/HEAD 加载占位、Settings 逐分支同步状态与按分支重试、中英 locale。

```sh
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

## English

See [README.en.md](README.en.md).

## License

MIT
