# Atoms.dev 实地调研报告

> 调研日期：2026-11-27
> 调研方式：Qoder 内置浏览器以**已登录账号**实地访问 + 页面 DOM/网络请求/前端 bundle 静态分析 + 只读 API 采样。
> 边界声明：全程**只读**。未发送任何生成请求、未创建/删除项目、未触发部署、未消耗积分。
> 标注约定：`[实测]` = 本次直接观察到；`[推断]` = 由证据推理，未直接验证。
> 脱敏约定：文中 `{uid}`、`{chat_id}`、`{ws_id}` 为占位符，不记录真实账号凭据。

---

## 1. 产品定位与功能全景

Atoms（DeepWisdom，前身 MGX / MetaGPT 团队）定位是 "AI Vibe Business Team"：用户用自然语言描述商业想法，平台调度多角色 Agent 团队完成 **调研 → 产品定义 → 全栈开发 → 部署上线 → 运营增长** 的闭环，交付"能收款的生产级 Web 应用"而非原型。`[实测+公开资料]`

功能全景（按本次观察到的客户端证据归类）：

| 域 | 能力 | 证据 |
|---|---|---|
| 构建入口 | 富文本 prompt 输入、`@agent` 提及、`#` 文件引用、附件、语音输入、构建模式选择 | dashboard DOM、`chat-input`/`editor-shared` chunk |
| 构建模式 | web / video / goal 等 project mode；team / race(竞速) / deep-research 等 agent 模式 | localStorage `mgx-project-mode`、`mgx-build-goal-mode-goal-selected`、`mgx-video-mode-selected`、`mgx-mobile-{race,team,deep-research}-mode-guide-dismissed` |
| Agent 团队 | Mike(Leader)、Iris(DeepResearcher)、Emma(PM)、Bob(Architect)、Alex(Engineer)、David(DataAnalyst)、Sarah(SEO)、Adrian(Ads) | dashboard 头像 alt 文本 `[实测]` |
| 工作台 | 消息流 + 多 Block 面板（Browser-RT / Editor / Terminal / Notebook）、文件树、版本管理 | `?block=Browser-RT`、`block-timelines` API |
| 交付托管 | 每项目 dev preview / prod latest / pinned vN 三套 wildcard 子域名；自定义域名 | `uris{dev,prod,custom}`、`/api/v1/domain/list` |
| 商业化 | 积分(credits)计量、每日免费额度、Free/Pro/Max 套餐、Stripe 计费、促销/倒计时/preview-bonus 实验 | wallet/plan/promotions API、pricing 页 |
| 协作 | workspace 多租户、RBAC、presence、文件夹、收藏、automations/chat-summaries | workspaces/rbac/presence API |
| 生态连接 | MCP servers、GitHub、Supabase、Stripe Connect、Google Ads、growth OAuth | `/api/v1/{mcp,github,supabase,stripe,google-ads,growth}/...` |
| 增长/内容 | 模板库(template-scenes)、Explore/AppWorld 公开作品、fork/remix、SEO、公开分享(access_mode/public) | themes/templates/public chats API、`fork_from`/`remix` 字段 |

---

## 2. 信息架构与路由 `[实测]`

```
/zh                     营销落地页（未登录）；登录后重定向 /zh/dashboard
/zh/login               登录
/zh/dashboard           创作首页（prompt 输入 + 模式选择 + 模板引导）
/zh/chat/{chat_id}      项目工作台；?block=Browser-RT|Editor|Terminal 决定右侧面板
/zh/pricing             套餐与积分
（侧栏入口）工作区 / 用户设置 / 套餐与积分 / 获取免费积分 / 新项目
（公开域）Explore / AppWorld：公开作品与模板，支持 remix/fork
```

- i18n 走路径前缀 `/zh`，`html lang=zh`，cookie `locale-lang`，Node BFF 提供 `/nodeapi/i18n/{locale}` 与 `/nodeapi/config-set/{key}/{locale}`。
- 工作台 URL 的 `?block=` 是**可分享的面板状态**：切换 block 会写 URL 并上报 `blockSwitch` 事件。`[实测]`
- 主题：`html.class=light|dark` + cookie `app-theme`；皮肤 `data-ui-skin=atoms`（暗示同一前端壳支持多品牌皮肤，MGX 遗留）。`[实测]`

---

## 3. 前端技术栈 `[实测]`

| 层 | 结论 | 证据 |
|---|---|---|
| 框架 | **Nuxt 3（Vue 3）+ Pinia**，SSR/混合渲染 | `window.__NUXT__` 含 `data/state/once/_errors/config/serverRendered/path/pinia`；CDN 路径 `nuxt-mgx/prod/assets` |
| 构建/分发 | Vite 产物，**组件级 CSS 拆分**（每个组件一个 hash css：`button.*.css`、`modal.*.css`、`chat-input.*.css`…44 个首屏 css） | link[rel=stylesheet] 列表；GA 自定义事件 `css_vs_js_timing` 上报 `css_ready_count=44` |
| 静态资源 | 腾讯云 COS 风格 CDN：`public-frontend-cos.metadl.com/nuxt-mgx/prod/`；后端产物 CDN `mgx-backend-cdn.metadl.com/mgx-backend-{appid}/production/{cluster}/...` | 资源 URL |
| UI 组件 | 自研组件库（button/select/tooltip/alert/modal/popover/toggle-switch/vaul-panel/avatar…），移动端抽屉用 vaul 风格 panel；iconfont 符号字体 | css chunk 名、`body.scrollbody--mobile-sidebar-slide-panel` |
| 富文本 | 输入框与消息 content 均为 **Quill Delta** 结构 `[{insert:"..."},{action_data:{uuid}}]` | messages API content 字段 `[实测]` |
| 状态缓存 | sessionStorage `messageList`（消息列表 disk 缓存）；localStorage 大量 `mgx-*` 引导/实验/布局键；cookie `chat-workspace-layout={"messageWidth":500,"collapsed":false}`、`chat_config={"agent_mode":"full"}` | storage 采样 |
| 埋点/客服 | PostHog **自托管** `ingest.atoms.dev`（含 flags/surveys/recorder/web-vitals/dead-clicks）、Clarity、Intercom、customer.io、GA4/Ads、TikTok、FB、Bing、Yahoo JP、Rewardful 等 | script/network |
| 一方化代理 | `atoms.dev/akgw/ag/g/c` = **服务端 GTM/GA4 收集代理**（第一方域名转发，抗拦截）；`atoms.dev/nodeapi/*` = Nuxt Node BFF | network `[实测]` |
| 性能自监控 | 自定义 `css_vs_js_timing`（css ready vs js hydration vs LCP）、`homepage_third_party_queue_completed`（第三方脚本队列完成率）、appViewer 加载里程碑（`appViewerLoadStarted/IframeLoadStarted`，measurement_version=3） | GA payload `[实测]` |

**前端工程要点（值得复刻）**：组件级 CSS 按需加载 + 第三方脚本排队初始化 + 首屏 css/hydration/LCP 自埋点 + 面板状态入 URL + 布局偏好入 cookie。

---

## 4. 关键交互逐屏分析

### 4.1 Dashboard（创作首页）`[实测]`
- 顶部促销 banner：倒计时（时:分:秒实时跳变）+ "立即升级"；曝光/点击均埋点（`promotion_entry_exposure`，含 `time_left_sec`）。
- Plan chip：`免费计划 · 升级`。
- 8 个 Agent 头像横排（团队感建立），H1 "你今天想创造什么？"。
- 输入区：contenteditable 富文本；placeholder 轮播（如 "@David 进行数据开发。"）；提示文案 "@agent 聊天，# 选择文件。"；左下 "+"（更多：附件/连接能力，带红点）；右下 模式选择（"构建" dropdown）、语音按钮、发送按钮（空内容置灰）。
- 引导系统：`template-guide:dashboard:v1:{uid}`、`greeting:visits:user:{uid}`、`greeting:user:{uid}:zh:{date}` —— 按用户/日期/访问次数做个性化 greeting 与模板引导，且一次性 dismiss 键控。`[实测 storage]`

### 4.2 侧栏与项目管理 `[实测]`
- 导航：新项目 / 套餐与积分 / 获取免费积分 / 工作区 / 用户设置。
- 项目列表过滤 tab：全部 / 已收藏 / 文件夹 / 最近；文件夹 CRUD（`chat-folders` API，需 `X-Workspace-Id`）。
- 列表项：标题 + 相对时间 + "更多操作"；分页 `cur_page/page_num=36`；`bon_only`、`is_starred`、`workspace_id` 过滤参数。
- 窄视口（<~900px）自动切移动布局：侧栏变 slide panel，工作台单列堆叠（消息流在上、预览卡片在下）。`[实测 584px 视口]`

### 4.3 Chat 工作台（核心）`[实测]`
- **Header**：菜单按钮、项目标题 + 下拉（版本/选项）、右上播放/预览按钮；"公开" 可见性、分享、版本切换。
- **消息流**（左栏，宽度可拖拽，cookie `messageWidth=500`）：
  - User 消息：富文本 Delta 渲染。
  - Agent 消息：role 头像 + `type=think` 的思考/说明文本 + **内联工具卡片**（content 中 `{action_data:{uuid}}` 占位 → 渲染为可点击 block 卡片）。
  - 工具卡片点击 → 右侧切换到对应 block 并定位（`blockSwitch`、`blockPin/blockUnpin`）。
  - **版本卡片**：cover 截图 + "版本 N" + summary + 克隆 / 预览 双按钮；下方 copy/like/dislike/更多 反馈条。
  - **建议 chips**：如 "添加多条赛道 / 添加云端排行榜 / 添加音效反馈"（LLM 生成的下一步建议，点击即填入输入框）。
  - 消息分组：`message-group`、`messageTask`（任务清单卡片：taskItemCheck/taskApproveClick/taskEditEnable → **可编辑/可勾选的 TODO 计划卡**）。
- **输入区**：积分余额条（"3.69 个免费积分今日剩余" + 立即升级 + 关闭）、附件 "+"、更多、语音；quota 耗尽时 `quota:daily_exhausted` 推送 + 弹窗（`quotaDailyExhausted` 埋点）。
- **右栏 Block 面板**（`block-timelines` 驱动，按 index 排序的时间线）：
  - `Browser-RT`：实时应用预览 iframe（dev preview 域名）；工具条：重新加载、新标签打开、返回聊天。
  - `Editor`：文件树 + 代码视图；文件内容来自 `.storage/{idx}/{hash8}/{name}` 快照；支持用户编辑回写（`fileSaveClick`、`editorCodeEdit`）、下载、引用到输入框（`fileReferenceFromEditor`）。
  - `Terminal`：命令输出流式追加（同一 terminal 会话文件被多次 timeline 条目引用）。
  - `Notebook`：cell 追加/outputs 合并（客户端有专门 merge 逻辑）。`[实测 bundle]`
  - `Browser`：agent 浏览器操作回放（screenshot/动作序列）。
- **布局**：`__mgx_chat_grid__` 布局档位；block 可 pin/unpin；面板切换写 URL。

### 4.4 预览、沙箱与版本 `[实测]`
- 三套 URI：
  - dev：`https://{cluster}-{chat_id}-preview.app.atoms.dev`（沙箱内 dev server，**休眠时 503**）
  - prod：`https://{uid}-{chat_id}-{n}-latest.app.atoms.dev`（已发布构建，静态/容器托管，休眠仍 200）
  - pinned：`...-{n}-v1.app.atoms.dev`；custom：用户域名（`domain/list`）。
- `user/detail.runtime_deploy_status=sleep`、`runtime_deploy_queue=-1` → **每用户/每项目运行时沙箱有 sleep/wake 生命周期与排队**。`[实测]`
- 版本对象：`version=v1`、cover（自动截图 webp 上 CDN）、summary（`summary_source=wiki`）、`build_status`、`metadata.version_operation_stages` =
  `["db_snapshot","good_path","version_create_notify","posthog","public_metadata","snapshot_observability","asset_binding","missing_secrets","version_observability","funcsea_config","quota"]`
  → **发布是一条多阶段 saga**，每阶段可观测、可失败重试。`[实测]`
- 安全：`security-scan-tasks?version=v1`（发布前安全扫描任务）。`[实测]`
- fork/remix：`fork_from`、`remix{type:snapshot,chat_id,version,stage}`、`forkable`、公开作品 `access_token`（免登录访问分享链接）。`[实测]`

### 4.5 商业化与增长 UI `[实测]`
- 积分余额多处冗余展示（header banner、输入区、wallet API 双份：`transaction/balance` 与 `wallet/account/balance`）。
- 套餐：Free $0（每日 15 积分）、Pro $20 起、Max $100 起（pricing 页）；entitlements catalog 下发到前端（workspace_limit/team_member_limit/roles…）。
- 实验体系：PostHog flags 驱动 rollout（`teamplan-workspace-rollout`）、`model_switching_variant=control`、`web_good_path_experiment`、preview_bonus 全链路埋点（exposure→select→checkout→success→expire）。
- "good path" 里程碑：`milestones.first_preview_at`、`good_path.web_completed_tasks` → **新手关键路径完成度运营**。

### 4.6 协作 `[实测]`
- `POST /chats/{id}/presence` 心跳；`workspaces/{id}/rbac/batch-check` 批量鉴权；权限点 `chat:read/chat:write/chat:delete/deployment:read/deployment:manage`。
- workspace roles：owner/admin/editor/viewer；project roles：editor/viewer；free 计划 `create_workspace=false`。
- `automations/chat-summaries`：会话摘要自动化（列表页标题/摘要来源）。

---

## 5. 实时通道与状态同步协议（复刻重点）`[实测 bundle]`

### 5.1 连接
- **Socket.IO v4 客户端**，同源 `wss://atoms.dev/socket.io`（`io("/", {...})`）。
- `transports:["websocket"]`（**禁用 polling 降级**）、`timeout:5000`、`query:{token}`（Bearer token 走 query）、`reconnection:true, attempts:10, delay:1s, delayMax:5s`。
- 房间模型：`emit("join_chat",{chat_id})` / `emit("leave_chat",{chat_id})`；服务端 `join_chat_ack{chat_id,ok,code}`；客户端 3s ack 超时标记 failed；**重连后自动 rejoin 所有房间**；引用计数管理多组件共享房间。

### 5.2 服务端推送事件（客户端 handler 实测）
| 事件 | 语义 |
|---|---|
| `msg:create` / `msg:update` | 消息创建/增量更新（流式 token 与状态） |
| `chat:update` | 项目元数据/状态变更 |
| `timeline:start` | 新 block 条目开始（is_running=true） |
| `timeline:content` | block 内容增量追加（Editor 按 content_index 去重；Terminal 字符串追加；Notebook cell/outputs 合并；Browser 覆盖） |
| `version:create` / `version:update` / `version:complete` | 版本 saga 进度；complete 触发预览链接刷新与 `chat:version-complete` 内部总线 |
| `join_chat_ack` | 入房确认 |
| `chat:delete`、`automations:update`、`quota:daily_exhausted` | 跨端同步/运营推送 |

### 5.3 可靠性设计（**最值得抄的一段**）
- **推送 + 拉取对账双通道**：watch `activeChat + isActiveChatWorking`，非工作态时执行 `syncLatestMessages() + refreshTimeline() + getChatById()` 三合一 read-repair。
- **revision guard**：每次拉取前 capture revision，响应回来比对，chat 切换即丢弃（防竞态串话）。
- **退避重试预算**：最多 3 次、`3s * 2^attempts`；耗尽后停止并提示 reconnect/reload。
- 断线期间 UI 不假死：sessionStorage `messageList` 兜底渲染 + 重连 rejoin + 对账补齐。
- 结论：**事件推送只负责"快"，HTTP 快照负责"对"**。复刻时必须实现这对组合，否则长任务必丢消息。

---

## 6. 后端架构分析

### 6.1 服务边界 `[实测]`
```
浏览器
 ├─ Nuxt SSR Node BFF      atoms.dev/nodeapi/*        (config/web、config-set/*、i18n、seo)
 ├─ 业务 API Gateway       atoms.dev/api/v1/*         (统一 envelope；Bearer + X-Workspace-Id)
 ├─ Socket.IO Gateway      atoms.dev/socket.io        (websocket-only；token query；chat 房间)
 ├─ Analytics 一方代理     atoms.dev/akgw/*           (GA4/GTM 服务端转发)
 ├─ 静态 CDN               public-frontend-cos.metadl.com
 ├─ 产物/文件 CDN          mgx-backend-cdn.metadl.com  (.storage 快照、cover)
 ├─ 应用托管 wildcard      *.app.atoms.dev            (dev preview / prod / pinned)
 └─ 独立控制台后端         console-backend.deepwisdom.ai (seo-changelog 等运营内容)
```
`[推断]` `/api/v1` 与 `/socket.io` 同域不同 upstream，由边缘网关（Nginx/Envoy 类）按 path 路由；业务服务内部大概率 gRPC/protobuf（workspace 时间戳为 protobuf `{seconds,nanos}` JSON 映射），对外 REST+JSON。

### 6.2 鉴权与多租户 `[实测]`
- Token：localStorage `token` + cookie `atoms_token`（199 字符，JWT 风格）；**API 鉴权只认 Header** `Authorization: Bearer`（cookie  alone 返回 4401）。
- 统一响应包：`{code, message, data, now_ts}`；`0` 成功、`4401` 未授权、`4001` 参数/租户头缺失（"必须提供 X-Workspace-Id"）。
- 租户上下文：`X-Workspace-Id` 头；workspace 级 entitlements + RBAC batch-check；权限点字符串化（`chat:write` 等）。
- 套餐路由：`POST /account/plan/routing/resolve`（按 plan/实验决定模型与能力路由）+ `GET /account/plan/configs`（模型目录 adv_models/basic_models、`power.protocol_version=2`）。
- 模型治理：`default_model=auto` + `model_switching_variant` 实验 + 每 chat `llm.default_model`；`agent_mode: lite|full`；`coding_agent.provider` 可插拔。

### 6.3 领域模型 `[实测 API 响应]`
```
User(id, username=Atoms_XXXXXXXX, email, role, lang, runtime_deploy_status, disk_quota_exceeded)
Workspace(id, owner_id, plan, is_default, roles, entitlements)
Chat/Project(chat_id:hex32, workspace_id, title, access_mode, show_in_explore,
             config{project.mode, framework, agent_mode, template_name, coding_agent, analytics},
             status, fork_from, remix, pinned_version, version_count, db_mode,
             uris{dev,prod,custom}, access_token, metadata{status, current_run{round_id,attempt}})
Message(id:int, round_id, attempt, role:User|Engineer|..., type:message|think|...,
        content:QuillDelta[], action_datas:ToolAction[], metadata.run{delta_credits,duration_sec,reason},
        version, snapshot_version, uuid)
ToolAction(command_name, uuid, src_path, file:.storage/{idx}/{hash8}/{name}, block_type, status, extra.phase)
BlockTimeline(index, block_type, block_owner, file, src_path, is_running, content_index, version)
Version(version:vN, summary, cover, link, build_status, metadata.version_operation_stages[], consume_credits)
File snapshot / Domain / Wallet / Plan / Promotion / Automation / McpConnector / Theme / Template
```
关键设计：
1. **消息即事件日志**：`round_id + attempt` 标识一次用户请求的重试轮次；消息不可变追加，`msg:update` 只做流式补全。
2. **工具调用与消息解耦**：content 里只放 `{action_data:{uuid}}` 占位，实体在 `action_datas`，block 时间线再按 index 聚合 → 三处引用同一 uuid，天然支持"点击消息卡片跳转到 block"。
3. **文件内容地址化**：每次编辑产生新快照 `.storage/{idx}/{hash8}/{name}`，旧版本可回放 → 版本 diff/回滚的基础。
4. **沙箱工作区路径**：`/data/chats/{chat_id}/workspace/app/frontend`（每 chat 持久卷）；模板 = React + Vite + Tailwind + shadcn/ui。`[实测 src_path]`

### 6.4 Agent 运行时 `[实测工具名 + 推断编排]`
- 角色集合（avatar/role 字段）：TeamLeader / DeepResearcher / ProductManager / Architect / Engineer / DataAnalyst / SEOSpecialist / AdsAgent。
- 工具命令集（bundle 实测）：
  - 编辑：`editor_read / editor_write / editor_edit_file_by_replace / editor_append_file / editor_similarity_search`
  - 终端：`terminal_run_command / terminal_run / terminal_preview`
  - 浏览器：`browser_goto / browser_click / browser_scroll` + `browsertool_{click,double_click,right_click,type,scroll,drag,hover,hotkey,wait,upload,take_screenshot,view,start,stop,go_back}`
  - 交付：`build_docker_image / deployer_deploy_to_public`
- 计量内嵌于每条消息 `metadata.run.delta_credits/delta_quota`（累计值），`reason=message_finish`、`duration_sec` → **计费与运行日志同源**。
- `[推断]` 编排为 SOP 式流水线（MetaGPT 血统）：Leader 分派 → Researcher/PM/Architect 产出文档 → Engineer 工具循环 → 构建/部署 Agent；race mode = 同 prompt 多模型并行产出 + 评分择优（公开资料佐证，未实测）。

### 6.5 执行沙箱与托管 `[实测+推断]`
- 每 chat 一个容器化沙箱（持久卷 + dev server）；`runtime_deploy_status: sleep|...` + queue → **空闲休眠、访问唤醒**（dev 域名休眠期 503，前端有 `previewTimeout/previewRetry/sandboxFull` 埋点与重试 UI）。
- 发布 = `build_docker_image` → 产物上 CDN/对象存储 → prod 子域名指向不可变版本（`-v1` / `-latest` 别名）→ 自定义域名 CNAME。
- `[推断]` 边缘用 wildcard TLS + 按 Host 路由到对应容器/静态桶；cluster 前缀（如 `e23yt`）= 沙箱集群/分片标识。

### 6.6 计量计费 `[实测]`
- 双账本视图：`transaction/balance`（展示）与 `wallet/account/balance`、`wallet/account/chat-quota?category=2&startTimestamp&endTimestamp`（按 chat 按时间窗归因）。
- 单位关系：`consume_quota ≈ consume_credits * 1e5`（11.3015 credits ↔ 1130147 quota）→ 内部整数最小单位记账，避免浮点。`[推断]`
- 套餐/促销：`plan/configs`、`plan/routing/resolve`、`promotions`、`transaction/stripe/billing`；quota 耗尽走 socket 推送 + 升级引导。

### 6.7 可观测与运营 `[实测]`
- PostHog 自托管（事件 + flags + surveys + recorder + web-vitals + dead-clicks）承担**实验与 rollout 单一事实源**（workspaces rollout.source=posthog）。
- 业务自埋点走 GA4 一方代理：性能（css/hydration/LCP）、第三方队列、appViewer 加载里程碑、inbox  fetch 耗时、quota/upgrade 漏斗。
- Intercom（客服 + identity JWT）、customer.io（ lifecycle 邮件）。
- `[推断]` 服务端另有 saga 阶段 observability（`snapshot_observability/version_observability` 阶段名暗示每阶段打点）。

### 6.8 复刻取舍建议
必须保留的"骨架级"设计：统一 envelope + 租户头、消息事件日志(round/attempt)、action uuid 三处引用、block timeline 增量协议、推送+拉取对账、版本 saga、内容地址文件快照、沙箱 sleep/wake、整数最小单位积分账本。
可以降级的：多模型 race 评分、PostHog 级实验平台、一方 analytics 代理、Intercom/customer.io、Notebook/Browser 回放 block、automations。

---

## 7. 证据附录

### 7.1 只读采样到的 API（节选，全部 `[实测]`）
```
GET  /api/v1/user/detail                     GET  /api/v1/configs/general
GET  /api/v1/workspaces                      POST /api/v1/workspaces/{id}/rbac/batch-check
GET  /api/v1/chats?cur_page&page_num[&workspace_id&is_starred&bon_only]
GET  /api/v1/chats/{id}                      GET  /api/v1/chats/{id}/messages?cur_page&page_num
GET  /api/v1/chats/{id}/versions             GET  /api/v1/chats/{id}/block-timelines
GET  /api/v1/chats/{id}/kvs/config?read_global=true
GET  /api/v1/chats/{id}/prompt-queue         POST /api/v1/chats/{id}/presence
GET  /api/v1/chats/{id}/errors               GET  /api/v1/chats/{id}/automations
GET  /api/v1/chats/{id}/security-scan-tasks?version=v1
GET  /api/v1/chat-folders                    GET  /api/v1/domain/list?chat_id
GET  /api/v1/ai/models                       GET  /api/v1/account/plan/configs
POST /api/v1/account/plan/routing/resolve    GET  /api/v1/account/transaction/balance
GET  /api/v1/wallet/account/balance?user_id  GET  /api/v1/wallet/account/chat-quota?chatId&category&startTimestamp&endTimestamp
GET  /api/v1/resource/storage/quota          POST /api/v1/promotions
GET  /api/v1/inbox/popups                    GET  /api/v1/public/announcement
GET  /api/v1/mcp/servers                     GET  /api/v1/mcp/chat-sessions/{id}/tools
GET  /api/v1/github/account                  GET  /api/v1/supabase/projects
GET  /api/v1/stripe/accounts                 GET  /api/v1/google-ads/accounts
GET  /api/v1/growth/oauth/status             GET  /api/v1/themes[?tags]
GET  /api/v1/public/template-scenes/templates
GET  /api/v1/public/chats?chat_ids&is_template
GET  /api/v1/files/view | /files/download | /files/workspace-assets/content
GET  /api/v1/public-files/chats/{id}/versions/{v}/files/view|download
POST /nodeapi/config/web                     GET  /nodeapi/config-set/{key}/{locale}
GET  /nodeapi/seo?path                       GET  /nodeapi/i18n/{locale}
WS   /socket.io?token=...                    (join_chat/leave_chat + 5.2 事件表)
```

### 7.2 关键响应摘录（脱敏）
```jsonc
// GET /api/v1/chats/{id}/messages 信封
{"code":0,"message":"成功。","data":{"total":N,"data_list":[...],"has_more":false,
  "round_state":...,"active_end":...},"now_ts":1795359281.11}
// message.content（Quill Delta + 工具占位）
[{"insert":"先读取模板说明…"},{"action_data":{"uuid":"0fb0d55c…"}}]
// action_datas[0].action_data
{"command_name":"editor_read","uuid":"0fb0d55c…","src_path":"/workspace/app/frontend/README.md",
 "file":".storage/3/030cd091/README.md","block_type":"Editor","status":"success","extra":{}}
// metadata.run（计费同源）
{"run":{"start_ts":…,"end_ts":…,"reason":"message_finish","duration_sec":31,
        "delta_credits":0.0866,"delta_quota":0.0866,"start_message_id":76812162}}
// version.metadata（发布 saga）
{"build_status":"success","summary_source":"wiki","version_operation_status":"completed",
 "version_operation_stages":["db_snapshot","good_path","version_create_notify","posthog",
   "public_metadata","snapshot_observability","asset_binding","missing_secrets",
   "version_observability","funcsea_config","quota"]}
// 未带 Authorization 时
{"code":4401,"message":"身份验证错误","now_ts":…}
// 缺租户头时
{"code":4001,"message":"必须提供 X-Workspace-Id","data":{},"now_ts":…}
```

### 7.3 Socket.IO 客户端配置（bundle 原文语义）
```js
io("/", { transports:["websocket"], path:"/socket.io", timeout:5000,
          query:{ token: getToken() }, autoConnect:true, reconnection:true,
          reconnectionAttempts:10, reconnectionDelay:1000, reconnectionDelayMax:5000 })
// 房间：emit join_chat/leave_chat；join_chat_ack 3s 超时；重连 rejoinAllChats
// 对账：syncLatestMessages + refreshTimeline + getChatById，revision guard，3 次 3s*2^n 退避
```

---

## 8. 未验证项与风险

1. **未观察 live run**：为避免消耗账号积分，未发送生成请求；`msg:update` 的流式粒度（token 级 vs 句级）、race/team 的内部调度顺序为推断。
2. 数据库/队列选型不可见（Postgres? MySQL? Redis? Kafka?）；protobuf Timestamp 仅暗示内部 gRPC。
3. 沙箱隔离强度（gVisor/Firecracker/普通容器）不可见；复刻时按普通容器 + 资源限额起步。
4. 模型目录中的型号名为平台内部别名，不代表真实供应商型号；复刻时用自己的模型路由表。
5. 公开资料（融资/赛马模式成本数字）仅作背景，不作为实现依据。