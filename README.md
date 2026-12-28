# vicissitude-plume · 渡尘之羽

> **面向 DSH 的多仓库 LLM Wiki 记忆插件**：把 Git 仓库里的 Markdown 知识库接入会话，让模型按需搜索、阅读、提交和检查长期记忆。

## 这个插件是什么

一个可直接安装进任意 DSH profile 的多仓库 Wiki 记忆插件。你在设置里接入多个 Git 仓库；每个会话在顶部选择当前 Wiki 后，模型就能通过五个普通工具搜索、阅读、提交和检查页面，并在系统提示词中收到该仓库的长期记忆指引，以及可选的、来自 Git 的短索引总览。你也可以在左侧栏的只读浏览页里查页面、链接、来源和历史。

记忆原文以仓库中的 `wiki/**.md` 为准，历史由 Git 保存；SQLite 只是每仓库、每分支可删除、可重建的搜索缓存。插件不创建记忆会话、不管理预设，也不依赖其它 ElyH 插件。

## 用途

- **长期记忆**：让模型把重要结论写回可查证、可修订、可互相链接的 Markdown 页面，而不是只留在聊天记录里。
- **多仓库并行**：个人记忆、工作笔记、项目知识库分别放在独立 Git 仓库；一个会话选一个 Wiki，没有跨库检索或自动合并。
- **跨分支使用**：同一次对话里，模型可按每次工具调用指定目标分支，读取主干或在实验分支提交，不必切换当前工作区。
- **亲自查阅**：在侧栏 Wiki 浏览页查页面、搜索结果、来源、反链、旧版本和 diff。
- **适合谁**：希望用 Git + Markdown 管理个人知识，并让 DSH 模型按需查阅、记录与修订这套 Wiki 的用户。

## 优势

- **原文归你所有**：标准 Markdown 与 Git 历史，不装插件也能阅读、回退、迁移或恢复。
- **写入可核对**：`wiki_commit` 是唯一写入口；一次批量修改对应一个 Git 提交，校验失败、版本过期或冲突时整批拒绝，不会留下半成品。
- **多分支互不干扰**：读、搜索、历史和检查按目标分支 HEAD 的快照工作；向非当前检出分支提交时不 checkout、不重置、不覆盖工作区的未提交改动。
- **凭据与仓库分离**：Git 凭据是可复用的独立条目，HTTPS 令牌保存在 DSH 凭据服务，SSH 使用系统 ssh-agent；仓库和状态文件都不保存明文令牌。
- **按会话开放**：只有选定了 Wiki 仓库的会话才获得五个工具；它不接管工具管理插件自己的逐项开关。
- **中英双语**：设置页、仓库选择器、只读浏览页和错误提示均有中文与英文界面。

## 功能

### 多仓库与会话选库

- 在「设置 → Wiki 记忆」添加、编辑或删除多个 Wiki 仓库，可使用本地绝对路径或远程 Git 地址。
- 空白新会话页顶部和已有会话标题栏右侧各有一个 Wiki 下拉选择器；默认「不使用 Wiki」，新会话继承同一工作区上次的选择。
- 选中的仓库在下一个模型步骤生效；该仓库的记忆提示词与短索引总览也按同一步骤边界注入系统提示词。未选库的会话（及其子代理）看不到五个 Wiki 工具，也不会注入提示词或总览；已选库会话的子代理沿会话树共享同一有效绑定，父会话打开或关闭时整个子树一起生效。
- 空仓库可按 `llm-wiki.json` 规范初始化；已有合法 Wiki 仓库可直接接入；非空普通 Git 仓库不会被强行改写。

### 记忆提示词与短索引总览

- 默认文本包含「让记忆连成网」指引：写到已有且相关的页面时，正文用 `[[目标页面的 pageId|显示文字]]` 引用（先用 `wiki_search`/`wiki_read` 确认 `pageId`），只链接真实存在且相关的页面，不只靠 `Index` 排目录；修订旧页时保留并补齐引用。
- 每个 Wiki 仓库独立保存一段可编辑的**记忆提示词文本**（没有每仓库启用开关，也不设固定字符上限），默认预置「Wiki 长期记忆」默认文本；旧状态缺少 `prompt` 时加载默认文本，旧 `{ enabled, text }` 记录迁移为只保留 `text`，缺失或非法存值回退默认文本，用户保存的空文本保留。
- 设置页每个仓库卡片的「删除」右侧有「记忆提示词」按钮，打开弹窗即可多行编辑文本、恢复默认、保存或取消；该弹窗不再有启用/关闭开关。
- 注入由**会话级**两个独立开关控制，位于顶部 Wiki 下拉菜单最底部，仅在已选具体仓库时显示：中文为「自动注入记忆提示词」「自动注入短索引总览」，英文为 `Auto-inject memory prompt`、`Auto-inject short index overview`。两个开关默认均为 `true`，保存在该会话的绑定（`session-bindings.json`）中；新会话只继承工作区的仓库选择，不继承非默认开关。选择「不使用 Wiki」时两个开关隐藏，且无论此前取值如何都不注入提示词或总览、五个工具保持隐藏；切换到另一仓库时开关按该会话保存的值继续生效。**子代理（含多层子代理）共享所属顶层会话的有效绑定与两个开关**：父会话选库/关库或切换开关时全部子代理同步生效，不单独保存自己的有效绑定；普通 fork 不继承。
- 仅当会话选中了仓库且对应开关开启时，才通过 DSH 官方 `systemPrompt` 的 Agent 作用域 section 注入系统提示词：记忆提示词来自仓库设置文本（section `vicissitude-plume:wiki-memory`，order 400）；短索引总览来自所选仓库**默认分支 HEAD** 的 active Markdown 页面 `wiki/overview.md` 正文（section `vicissitude-plume:wiki-overview`，order 410，排在记忆提示词之后）。两者均 `interpolate:false`，不写入仓库、不作为用户消息发送，也不走 `agent.inject`。
- 总览直接读取 Git 中该提交的 blob（不是 SQLite，也不在插件 state 另存内容），不会自动创建、不会截断、没有字符数限制；页面缺失、正文为空/纯空白或已归档时该 section 为空。`wiki_commit` 成功修改总览、选库、切换开关、仓库默认分支/配置变更、卸载，以及 DSH 启动、每回合首步或手动「拉代码并重建索引」触发 fast-forward 改变默认分支 HEAD 后，都会刷新或移除对应 section；没有轮询。
- 会话开始时（含继承工作区选库的新会话）两个 section 即按当前开关生效；上下文压缩后的下一次模型尝试由 DSH 按当前活跃 section 重建系统头，两个 section 都会保留。修改文本/开关或切换选库后，下一个模型步骤的提示词组装、工具门控与步骤 pin 使用同一新选择。

### 五个模型工具

| 工具 | 作用 |
|---|---|
| `wiki_search` | 在目标分支的 Wiki 中搜索候选页面，返回标题、路径、修订和摘要片段。 |
| `wiki_read` | 读取页面正文、链接/反链、来源、当前或历史版本；支持分页续读。 |
| `wiki_commit` | 批量创建、修订、归档或恢复页面，或用 `createSource` 建立不可变来源及 raw 快照；每个批次是一个 Git 提交，最多 200 条操作，支持幂等重试。 |
| `wiki_history` | 查看指定页面的提交历史、提交 note 和 diff。 |
| `wiki_lint` | 检查坏链、缺失来源、重复别名、索引遗漏和搜索缓存状态，只报告不改页面。 |

- 五个工具都接受可选 `branch`；省略时使用仓库的**默认分支**。
- `wiki_commit` 还接受 `createBranch: true`：必须同时显式填写一个尚不存在的 `branch`，从默认分支 HEAD 新建并提交；不会自动创建分支。
- 每次 `wiki_commit` 在写锁内先做远端预检：`git fetch --no-tags origin` 后比较本地目标分支与 `refs/remotes/origin/<branch>`（`createBranch` 时检查默认分支 HEAD）。本地 HEAD 是远端 HEAD 的祖先时先安全 fast-forward，再基于新 HEAD 做 snapshot / `baseRevision` / 指纹 / 提交 / push；本地领先时保留；历史分叉返回 `WIKI_REMOTE_DIVERGED` 且不提交、不覆盖；fetch 认证/网络失败会记录状态并安全拒绝提交；无 `origin` 的本地仓库照常提交。
- `wiki_commit` 一次最多接受 200 条操作（页面操作和 `createSource` 合计）。`createSource` 用 `sourceId`、`record` 与可选的 `rawContent` 在同一提交中写入 `sources/<sourceId>.json` 和 `raw/` 原文快照；来源记录与 raw 路径写入后不可覆盖，同批 `sourceRefs` 可以引用同批创建的来源。
- 没有 `branch` 或分支名不合法时会返回错误和可用分支列表。

### 只读 Wiki 浏览

- 左侧栏的「Wiki 浏览」是全宽主页面：桌面为页面/搜索结果列表 + Markdown 阅读区，窄屏自动单列。
- 顶部「查看分支」下拉可选择任意可用本地分支；浏览、搜索、读取、历史和 lint 都按所选分支进行。
- 顶部有「拉代码并重建索引」按钮：对当前选中的仓库和当前「查看分支」执行通用 `git fetch --no-tags origin`，仅在本地 HEAD 是远端 HEAD 祖先时安全 fast-forward；分叉、fetch 失败或 dirty/untracked 等按错误安全拒绝。等待期间按钮 disabled/busy（防止重复点击），成功后重新加载列表、当前页和已加载的 lint，并强制 `SearchService.ensureFresh` 重建当前分支 SQLite 搜索索引（即使 up-to-date / 本地领先 / 无 origin 也检查）；失败显示真实脱敏错误。该按钮不 push、不 merge、不 rebase、不 force。
- 支持全文搜索、包含归档页、查看链接与反链、来源原文、旧版本、续读、历史分页和 lint 结果。
- 浏览页不直接编辑页面内容；除了只做 fetch + 安全 fast-forward 的「拉代码并重建索引」按钮外只读，写入只通过模型调用 `wiki_commit` 或直接修改 Git 仓库。
- 顶部有「页面 / 图谱」切换：**图谱** 从当前查看分支 HEAD 的页面和真实 `[[pageId|文字]]` 引用构建 2D SVG 图谱（`browserGraph`，无第三方图库），节点按 kind 着色、按连接度缩放，支持全局图 / 以当前选中页为中心的局部图（深度 1–3）、kind 与关键词筛选、显示/隐藏孤立页和归档页、悬停高亮邻居与连接数、点击节点打开页面、缩放/平移/适配。默认显示的浅色虚线是**同目录结构辅助线**，只帮助布局分组，不是真实引用，可在侧栏关闭。图谱完全只读，不修改仓库或 SQLite。

### 设置、凭据与同步

- 仓库卡片显示默认分支、当前检出分支、可用分支、工作区状态、待推送提交以及每个分支的同步状态和最近错误。
- 可配置是否在提交后自动 push；push 始终使用该仓库选择的 Git 凭据且不强制推送。通用远端同步共有四个自动/手动触发点：**DSH 启动（加载插件）**时在 `init()` 中异步、不阻塞启动地按顺序拉取所有已配置仓库的默认分支一次（`service.startupSync` 可等待该轮完成；无 origin 跳过，失败记录 sync 状态并继续其它仓库）；已选仓库的会话每个新回合第一个 `agent/pre-step` 自动拉取一次；每次 `wiki_commit` 写前预检；设置页仓库卡片（默认分支）与 Wiki 浏览页（当前分支）的「拉代码并重建索引」手动按钮。另有 `retrySync` 先安全拉取再推送。它们都执行同一通用 Git 命令 `git fetch --no-tags origin` 并比较本地分支与对应 remote tracking ref：本地 HEAD 是远端 HEAD 祖先时自动 fast-forward——checked-out 分支复用 `pendingReconcile` + `git read-tree` 安全更新工作区并重建该分支 SQLite 搜索索引，非 checked-out 分支只做本地 ref CAS 更新并重建该分支缓存；同时刷新提示词/总览缓存。本地已领先则保持原样，dirty/untracked 工作区不会被覆盖。远端历史与本地分叉时只把该分支标记为 diverged 并停下，不会自动 merge、rebase 或 force push。所有远端/托管平台走同一条通用 Git CLI，不使用任何供应商专用 API，也不使用定时器轮询。
- 设置页每个仓库卡片有与浏览页同名的「拉代码并重建索引」按钮：对默认分支调用 `pullRepo(repoId)`（浏览页带当前 branch），等待时禁用并 `aria-busy`，成功刷新 HostSnapshot 并显示完成提示，失败显示真实错误。该手动 RPC 绝不 push。
- HTTPS 凭据可填写用户名和可选的 Git 服务器地址：保存后会尝试通过系统 Git 凭据助手弹出登录；若没有弹窗或失败，可按界面中的通用 Token 教程设置访问令牌。
- 弹窗表单提供保存中/初始化中反馈、错误保留输入、测试连接和关闭后的焦点还原。
- 不保存固定的 Git 提交身份；提交作者和提交者使用该仓库自身的 Git 配置（`user.name` / `user.email`）。

## 环境要求

| 依赖 | 版本或说明 |
|---|---|
| DSH | `^0.4.0-rc.1` |
| Node.js | `^24.22.3 || >=26.13.1`（使用内置 `node:sqlite`） |
| Git CLI | 可用的 `git`；提交前需为仓库或全局配置 `user.name` 和 `user.email` |
| 远程仓库认证 | HTTPS 使用 DSH 凭据或系统 Git 凭据助手；SSH 使用 ssh-agent |

## 安装

先选好目标 DSH profile（下文的 `<profile>`）。

**从 npm 安装：**

```sh
dsh plugin --profile <profile> add @trisetide/vicissitude-plume@0.4.2
```

**从 GitHub 安装：**

```sh
dsh plugin --profile <profile> add github:TriSeTide/dsh-vicissitude-plume
```

**开发态安装本地目录：**

```sh
dsh plugin --profile <profile> add link:/absolute/path/to/vicissitude-plume
```

安装后 profile 的 `dependencies` 与 `dsh.profile.bundles` 会同时加入本包（由 `dsh plugin add` 或 DSH 插件管理器维护）。按界面提示重载或重启 DSH 后生效。Web 端已验证随 npm 包内置构建好的 `lib/client.js`，不需要额外前端构建。

## 配置

插件通过 bundle 行 `elysia-vicissitude-plume` 挂载，配置通常不需要修改：

```yaml
- insert:
    - id: elysia-vicissitude-plume
      name: '@trisetide/vicissitude-plume'
      config:
        stateDir: !!js dshHomePath('vicissitude-plume')
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `stateDir` | 绝对路径（必填） | 插件状态目录，默认 `dshHomePath('vicissitude-plume')`，保存仓库配置（含每个仓库的记忆提示词文本）、凭据元数据、会话绑定（含两个会话级注入开关）和工作区最近选择。 |

仓库与凭据在「设置 → Wiki 记忆」中配置：

- 仓库：名称、本地路径或远程 URL、**默认分支**、Git 凭据、提交后自动 push，以及仓库卡片上的「记忆提示词」文本（多行编辑，可恢复默认）。
- HTTPS 凭据：用户名（必填）、可选的 Git 服务器地址和访问令牌/密码；SSH 使用 ssh-agent。
- 如果远程登录需要 Token，按凭据区标题下的链接打开获取 Token 教程。
- Wiki 仓库布局：`llm-wiki.json`（`format: "llm-wiki"`、`version: 1`）、`wiki/**.md`（可选 `wiki/overview.md` 短索引总览）、可选 `sources/*.json` 与 `raw/`、排除 `.cache/` 的 `.gitignore`。

## 使用

1. 打开 DSH「设置 → Wiki 记忆」，点「添加仓库」，填写名称和本地绝对路径或远程 Git URL，选择默认分支、凭据与自动 push，保存；空仓库会初始化最小 Wiki 结构并生成首个提交。
2. 在空白新会话页顶部选项行，或在已有会话顶部标题栏右侧的 Wiki 图标菜单中，选择要使用的仓库（或「不使用 Wiki」）。已选仓库时菜单最底部有「自动注入记忆提示词」「自动注入短索引总览」两个会话级开关，默认开启，可随时分别切换。
3. 选库后，模型可在下一个步骤调用 `wiki_search`、`wiki_read`、`wiki_commit`、`wiki_history`、`wiki_lint`，并按两个开关在系统提示词中收到该仓库的记忆提示词与/或 `wiki/overview.md` 的短索引总览。五个工具默认作用于仓库的默认分支；在工具参数中传 `branch` 可操作任一已有本地分支。
4. 在设置页该仓库卡片点击「记忆提示词」可修改文本；恢复默认会恢复默认文本。保存后已选该库的会话在后续步骤看到新内容。要让总览生效，在仓库默认分支上用 `wiki_commit` 创建/修订 active 的 `wiki/overview.md`（或直接经 Git 提交）。
5. 要让模型创建新分支，需在 `wiki_commit` 中同时传 `branch` 和 `createBranch: true`。
6. 打开左侧栏「Wiki 浏览」可按分支只读查看页面、搜索结果、来源、历史与 lint；如需改写，直接编辑仓库文件或用 `wiki_commit`。
7. 另一个克隆/实例 push 后，本机会在 DSH 启动时自动拉取所有已配置仓库的默认分支；已选仓库的会话在下一回合第一个步骤自动 fast-forward；也可以随时点击 Wiki 浏览页（当前分支）或设置页仓库卡片（默认分支）的「拉代码并重建索引」。直接调用 `wiki_commit` 也会先执行同样的远端检查再提交。成功拉取后搜索索引与提示词/总览缓存都会刷新。

## 数据与权限

- **原文与历史**：`wiki/**.md` 是唯一正文来源，Git 提交是版本历史；可选的 `wiki/overview.md` 是 Git 跟踪的短索引总览，插件只从默认分支 HEAD 读取其正文。`llm-wiki.json` 标识仓库格式；`sources/`、`raw/` 用于保存来源元数据和原始材料，可由 `wiki_commit` 的 `createSource` 与 `rawContent` 原子写入。
- **派生缓存**：每个仓库/分支的 `.cache/llm-wiki/` 搜索索引可删除并自动重建；当前不实现 `log.md`、`catalog.json` 或独立链接表，链接/反链按需从目标分支 HEAD 解析。
- **插件状态**：`stateDir` 下的 `repositories.json`、`credentials.json`、`session-bindings.json`、`workspace-defaults.json` 只保存配置、元数据和绑定，不保存访问令牌或密码。每个仓库的 `prompt: { text }` 保存在 `repositories.json`；每个会话的 `repoId`、`injectMemoryPrompt`、`injectOverview` 保存在 `session-bindings.json`；`workspace-defaults.json` 只保存 `repoId` 与时间，不保存开关，也不继承开关。总览内容不进入插件状态或 SQLite。
- **凭据**：HTTPS 的 Token/密码只存在 DSH credentials 服务中；SSH 不保存密码，使用 ssh-agent。URL 中的账号信息会在显示和错误信息中脱敏。
- **写入边界**：只有 `wiki_commit` 会写仓库；一个提交原子更新目标分支，非当前检出分支不触碰工作区。`wiki_lint` 和其他读取工具不修改页面。
- **权限**：沿用 DSH 与本机文件系统权限，不建立额外角色系统。未选库的会话及其子代理经标准 `tools.restrict({ deny })` 隐藏并拒绝五个工具；选库后根会话及全部子代理解除本层拦截，但其它工具管理插件仍可独立禁用某个工具（掩码取交集）。
- **范围**：不做跨仓库搜索/链接、自动 merge/rebase、force push 或自动身份配置；自动 fetch 与安全 fast-forward 只在上述四个触发点（启动自动拉、每回合首步 `agent/pre-step`、两个手动按钮）、`wiki_commit` 预检与 `retrySync` 时发生，且仅限本地 HEAD 是远端 HEAD 祖先的快进。远端分叉、fetch 认证/网络失败、dirty/untracked 工作区、校验失败和冲突都会停下并报告。除这些 Git 操作外，插件不接入额外网络服务、供应商 API 或轮询。
- **停用与卸载**：注销五个全局工具、会话过滤、每个 live Agent 作用域的记忆提示词与短索引总览两个 section、事件/RPC 与界面入口；仓库文件、插件状态（含提示词配置与会话开关）与会话绑定保留，重新挂载后可继续使用。

## 开发

```sh
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

- Host 入口为 `src/index.ts`；Host 代码位于 `src/repo/`、`src/session/`（含 `prompt-injection.ts`）、`src/wiki/`（含 `overview.ts`）、`src/service.ts`、`src/tools.ts`、`src/prompt.ts`。
- Web Client 位于 `src/client/`；`pnpm run build` 编译 Host 到 `lib/`，`pnpm run bundle` 使用捆绑的 DSH Client 构建预设生成 `lib/client.js`。
- 测试使用真实 Git 仓库、裸远程仓库、Cordis 上下文、真实 DSH ToolsService/AgentLoop 以及 jsdom 客户端交互；重点覆盖多仓库初始化、凭据、会话绑定与工具可见性（含子代理/孙代理沿 parentSession 继承根会话仓库、父切换联动及外部工具掩码叠加）、会话级双开关（含子代理继承）、真实 DSH `systemPrompt` 按 Agent 作用域注入记忆提示词与 Git 短索引总览（含缺失/空/归档、`wiki_commit` 刷新、默认分支切换、压缩后重建）与卸载清理、默认提示词迁移与校验、原子提交/恢复、多分支缓存与同步、双 clone 共用一个裸远程时的事件自动 fast-forward、DSH 启动自动拉取（含失败仓库隔离）、`pullRepo` 手动拉取（含 up-to-date 重建缓存、本地领先不 push、分叉/认证失败拒绝且仍确保缓存）、提交前远端预检、脏/untracked 工作区保护、浏览页/设置卡片“拉代码并重建索引”按钮的 busy/刷新/错误反馈、浏览页和设置弹窗。

## English

[English README →](./README.en.md)

## License

MIT
