# Atoms-like 平台实现方案与实施步骤

> 配套调研：[atoms-dev-research.md](../research/atoms-dev-research.md)（证据与标注约定同该文档）
> 本文是**决策文档**：D1–D6 为待用户拍板的决策点，P0–P5 为可独立验收的实施分期。选定后再动代码。
> 约束前提：本机 Windows **无 Docker**；用户自备阿里云 ECS 与百炼(DashScope) API key；交付物需"可部署、可面试验收"。

---

## 1. 目标与非目标

**目标**：复刻 atoms.dev 的核心闭环与交互质感 ——
自然语言想法 → 多角色 Agent 协作 → 流式工作台（消息流 + Editor/Terminal/实时预览 block）→ 版本化发布 → wildcard 子域名可访问的真实应用；附带积分计量与套餐门槛。
并含：**注册功能**、**独立入口的管理面**（注册用户管理、模型配置、审计）、**监控面**（各服务/容器/队列状态），以及**多租隔离、限流、扩展路径与性能预算**（ADR-0004/0005/0006）。

**非目标（首期明确不做）**：Stripe 真实收款、Google Ads/Supabase/GitHub 等第三方 Connect、SEO/Ads Agent、视频模式、PostHog 级实验平台、移动端 App、SOC2 合规。

**验收哲学**：每一期结束都有一条"面试可演示路径"（见 §6），而不是"代码写完了"。

---

## 2. 决策点（待选择）

### D1 技术栈
| 选项 | 内容 | 优点 | 代价 |
|---|---|---|---|
| **A（推荐）** | TS monorepo：前端 **Nuxt3 + Pinia**（对齐 atoms 交互与 SSR）；后端 **Fastify + Socket.IO + BullMQ + PostgreSQL + Redis**；单语言 | 与目标站前端同构、类型贯通前后端、事件协议一处定义、面试讲得清 | Agent 编排需自研（不蹭 MetaGPT 生态） |
| B | Python FastAPI + 自研/MetaGPT 编排 + React/Vite 前端 | 贴近 DeepWisdom 技术血统、可复用 MetaGPT SOP | 双语言双类型系统、SSR 与 socket 协议要写两遍、本机验证链更长 |

推荐 A 的理由：求职 demo 的胜负手是**闭环完整度与可验证性**，单语言 monorepo 能把"事件协议单一事实源"做成亮点；MetaGPT 血统可在文档中说明编排设计参照其 SOP 思想。若用户更想展示 Python Agent 能力，选 B，分期不变。

### D2 代码执行沙箱
| 选项 | 内容 | 优点 | 代价 |
|---|---|---|---|
| **A（推荐）** | ECS 上 **Docker container per project**（持久卷 + 内嵌 dev server），sleep/wake = stop/start + 访问唤醒代理 | 与 atoms 行为同构（503→wake）、隔离真实、可演示 | 需要 ECS Docker；首验在 ECS 做 |
| B | 进程级 workdir + 受控 child_process（无容器） | 本机 Windows 也能跑通闭环 | 隔离弱、与目标架构偏离、面试说服力低 |
| C | 托管沙箱服务（E2B 类） | 省运维 | 外部依赖/费用/不可控 |

推荐 A，B 作为**本机开发降级模式**（同一 SandboxDriver 接口双实现：`docker` / `local-process`），保证无 Docker 的本机能跑通除容器隔离外的一切。本机测试的两种完整模式见 §10。

### D3 实时通道
| 选项 | 内容 | 结论 |
|---|---|---|
| **A（推荐）** | **Socket.IO（websocket-only）+ HTTP 对账回路**，事件名对齐 atoms（`msg:create/msg:update/timeline:start/timeline:content/version:*`） | 与调研 §5 完全同构，房间/ack/rejoin/退避均可直接照抄设计 |
| B | 纯 SSE + 轮询 | 实现 simpler，但丢房间/双向 ack 语义，协作 presence 难做 |

### D4 应用托管与域名
| 选项 | 内容 | 结论 |
|---|---|---|
| **A（推荐）** | ECS 上 **Traefik/Caddy wildcard TLS**（`*.app.<你的域名>`），Host 路由：`{cluster}-{chat}-preview` → 沙箱 dev server；`{uid}-{chat}-{n}-{vN|latest}` → 不可变发布产物 | 与 atoms URI 方案同构 |
| B | 单域名路径前缀 `/preview/{chat}/` | 无 wildcard 证书时的降级；iframe 相对路径/cookie 隔离问题多 |

证书与域名细则：
- **有自有域名（推荐）**：阿里云 DNS 加 A 记录 `@` 与 `*.app` 指向 ECS公网 IP；Traefik 用 **DNS-01（alidns provider）** 签 `domain` + `*.app.domain` 两张证书（含 wildcard），自动续期。
- **无域名降级 1**：单域名 + 路径前缀 `/preview/{chat}/`（D4-B），HTTP-01 单证书即可；iframe 与主站同源 https，无 mixed-content 问题；代价是 URI 形态与 atoms 不同构。
- **无域名降级 2**：`nip.io/sslip.io` 泛解析**只能 HTTP**（不控制 DNS zone，无法 DNS-01；wildcard 也无法 HTTP-01）。https 主站嵌 http iframe 会被 mixed-content 拦截 → 只能全站 HTTP 演示，**不建议用于验收**。
- **本机开发**：`*.localhost` 被浏览器原生解析到 127.0.0.1，无需 hosts 与证书（localhost 安全上下文豁免）。

### D5 LLM 接入
| 选项 | 内容 | 结论 |
|---|---|---|
| **A（推荐）** | **OpenAI-compatible 适配层**，默认百炼 DashScope（qwen-max/qwen-plus/qwen-coder），模型路由表 + `default_model=auto` 策略 | 用用户自有 key；多模型目录/竞速模式后续可插 |
| B | 直连多家原生 SDK | 适配成本高，首期无收益 |

### D6 首期范围（Tier）
| Tier | 内容 | 适合 |
|---|---|---|
| T1 | P0–P2：注册 + 单 Engineer 闭环 + 工作台三 block + 版本发布 + 预览托管 + 积分账本 | 最小闭环 |
| **T2（推荐起点）** | T1 + P3：管理面（用户/模型配置/审计）+ 监控面 + 多租加固与压测 | 求职演示差异化最强 |
| T3 | T2 + P4 多 Agent 团队/深度研究 + P5 商业化与协作 | 完整对标核心 |
| T4 | + P6 生态连接与运营 | 按需 |

---

## 3. 推荐组合下的目标架构

```
                        ┌──────────────────────────────────────────┐
                        │  Nuxt3 SSR (BFF: /nodeapi config/i18n/seo) │
                        │  Pinia stores: chat/message/timeline/      │
                        │  version/wallet/workspace                  │
                        └───────────────┬──────────────────────────┘
  Admin SPA(独立 Host admin.*) ─ /api/v1/admin/* (platform_role + 审计)
                 REST /api/v1 (envelope) │ Socket.IO /socket.io (rooms)
                        ┌───────────────▼──────────────────────────┐
                        │  API Gateway (Fastify)                    │
                        │  auth(Bearer) + tenant(X-Workspace-Id)    │
                        │  + RBAC + plan entitlements               │
                        ├──────────────┬───────────────┬───────────┤
                        │ chat-service │ run-orchestrator│ billing  │
                        │ (PG 事件日志) │ (BullMQ worker) │ (ledger) │
                        └──────┬───────┴───────┬───────┴─────┬─────┘
                               │               │             │
                        ┌──────▼──────┐ ┌──────▼──────┐ ┌────▼─────┐
                        │ PostgreSQL  │ │ SandboxMgr  │ │ Redis    │
                        │ messages/   │ │ docker|local│ │ pub/sub+ │
                        │ actions/    │ │ sleep/wake  │ │ queue    │
                        │ versions/   │ └──────┬──────┘ └──────────┘
                        │ ledger/...  │        │ dev server / build
                        └─────────────┘ ┌──────▼──────────────────┐
                                        │ Traefik wildcard TLS    │
                                        │ *.app.domain → sandbox/ │
                                        │ immutable publish store │
                                        └─────────────────────────┘
对象存储(MinIO/OSS)：.storage/{idx}/{hash8}/{name} 快照 + cover + 发布产物
```
监控面（ADR-0005）：各服务 `/healthz` `/readyz` `/metrics` → Prometheus(internal) + cAdvisor + node-exporter；admin 看板经 server 代理 PromQL 渲染；Grafana 可选 profile。

**单一事实源原则**：`packages/protocol` 定义 envelope、事件名、payload zod schema、工具命令名；前后端共同 import，禁止手写第二份。

---

## 4. 核心数据模型（DDL 草案，PostgreSQL）

```sql
users(id, username, email, password_hash, role, platform_role, lang, status, created_at)  -- platform_role: user|admin，与 workspace role 正交
workspaces(id, owner_id, name, plan, is_default)
workspace_members(workspace_id, user_id, role)          -- owner/admin/editor/viewer
chats(chat_id uuid pk, workspace_id, owner_id, title, access_mode, status,
      config jsonb, fork_from, pinned_version, created_at, updated_at)
messages(id bigserial, chat_id, round_id bigint, attempt int, role, type,
         content jsonb, metadata jsonb, version, uuid uuid, created_at, updated_at)
tool_actions(id bigserial, chat_id, message_uuid uuid, uuid uuid, command_name,
             src_path, file_key, block_type, status, extra jsonb, created_at)
block_timeline(chat_id, index int, block_type, block_owner, file_key, src_path,
               is_running, content_index, version, created_at, pk(chat_id,index))
versions(chat_id, version, summary, cover_key, link, build_status,
         consume_credits bigint, metadata jsonb, created_at, pk(chat_id,version))
version_stages(chat_id, version, stage, status, detail jsonb, ts)   -- saga 可观测
file_snapshots(file_key pk, chat_id, idx, hash8, name, size, mime, created_at)
domains(id, chat_id, host, kind, verified_at)
ledger_entries(id bigserial, user_id, chat_id, round_id, delta_quota bigint,  -- 1e-5 credit
               reason, ref_message_id, created_at)                          -- 只追加
wallets(user_id pk, balance_quota bigint, daily_free_quota bigint, reset_at)
plans / plan_entitlements(jsonb catalog)
model_configs(id, alias, provider, base_url, upstream_model, enabled, credit_price_quota,
              weight, version, updated_by, updated_at)
admin_audit(id, admin_id, action, target_type, target_id, before jsonb, after jsonb, ip, created_at)
sandboxes(chat_id pk, driver, container_id, status, last_active_at, volume_path)
```

要点：`ledger_entries` 只追加、余额为物化视图/触发器维护；`delta_quota` 整数（1 credit = 1e5 quota，对齐调研 §6.6）；消息与工具调用通过 uuid 关联（三处引用：content 占位 / tool_actions / block_timeline）。核心表启用 **RLS** 兜底隔离、索引与限流默认值见 ADR-0006（P0 即落，非后期补）。

---

## 5. 契约草案（对齐 atoms 命名）

### 5.1 REST（统一 envelope `{code,message,data,now_ts}`；0/4401/4001/4403(权限)/42901(quota)/50001）
```
POST /api/v1/auth/register|login|refresh          GET /api/v1/user/detail
GET  /api/v1/workspaces                           POST /api/v1/workspaces/{id}/rbac/batch-check
POST /api/v1/chats                                GET /api/v1/chats?cur_page&page_num&workspace_id
GET  /api/v1/chats/{id}                           GET /api/v1/chats/{id}/messages?cur_page&page_num
POST /api/v1/chats/{id}/messages   (提交 prompt → 创建 round, 入队)
POST /api/v1/chats/{id}/stop                      GET /api/v1/chats/{id}/prompt-queue
GET  /api/v1/chats/{id}/block-timelines           GET /api/v1/chats/{id}/versions
POST /api/v1/chats/{id}/versions   (发布 saga)     GET /api/v1/chats/{id}/versions/{v}
GET  /api/v1/files/view?path=                     GET /api/v1/files/workspace-assets/content?path=
POST /api/v1/chats/{id}/presence                  GET /api/v1/account/plan/configs
GET  /api/v1/wallet/account/balance               GET /api/v1/wallet/account/chat-quota?chatId&...
GET  /api/v1/configs/general                      GET /api/v1/ai/models
POST /api/v1/auth/register   (公开；仅 regular + 默认 workspace；admin 只能 seed)
-- admin 命名空间（platform_role=admin + 全量审计）--
GET   /api/v1/admin/users?keyword&cur_page&page_num
PATCH /api/v1/admin/users/{id}                    (status/plan/quota)
GET/POST/PATCH/DELETE /api/v1/admin/models[/{id}] (版本化热生效)
GET   /api/v1/admin/audit?cur_page&page_num
GET   /api/v1/admin/monitoring/overview           (服务状态表+队列+沙箱池)
GET   /api/v1/admin/monitoring/series?metric&range (服务端代理 PromQL)
-- 各服务探针（仅 internal 网络）-- GET /healthz /readyz /metrics
```

### 5.2 Socket.IO（websocket-only；query token；房间 join_chat/leave_chat + ack）
```
S→C: msg:create, msg:update, chat:update,
     timeline:start, timeline:content, timeline:end,
     version:create, version:update, version:complete,
     quota:daily_exhausted, join_chat_ack
C→S: join_chat{chat_id}, leave_chat{chat_id}
```
客户端必须实现：ack 3s 超时、重连 rejoin、**对账回路**（syncLatestMessages + refreshTimeline + getChatById，revision guard，3 次指数退避）。

### 5.3 工具命令集（首期子集）
`editor_read / editor_write / editor_edit_file_by_replace / terminal_run_command / browser_goto / browser_take_screenshot / deployer_deploy_to_public`
（其余 browsertool_* 与 editor_similarity_search 留到 P3/P4。）

---

## 6. 分期实施步骤与验收

### P0 地基（0.5–1 天）
1. monorepo 骨架：`apps/web`(Nuxt3)、`apps/server`(Fastify)、`packages/protocol`、`packages/ui`、`packages/sandbox-driver`。
2. 宪法/rules/CI 脚本就位（本目录已交付宪法与 rules，见根目录）。
3. PG + Redis + MinIO 的 ECS compose 文件 + 本机降级说明（本机无 Docker → 用云托管 PG/Redis 或 ECS 起）。
4. envelope/错误码(含 4403)/鉴权中间件/租户头/RBAC 骨架 + **RLS 迁移 + 令牌桶限流** + 注册(仅 regular + 默认 workspace) + zod 契约测试。
**验收**：`pnpm verify` 全绿；register/login 拿到 Bearer；缺租户头返回 4001；未授权 4401；跨 workspace 直查被 RLS 拒绝；限流触发 429（与 atoms 行为对齐处一致）。

### P1 单 Agent 闭环 + 流式工作台（4–6 天）
1. SandboxDriver 双实现（docker / local-process）；workdir 模板 = Vite+React+Tailwind+shadcn。
2. run-orchestrator：round/attempt 状态机；Engineer Agent 工具循环（LLM function-calling → 工具执行 → 事件落库 → socket 推送）。
3. 消息事件日志 + tool_actions + block_timeline 增量写入；`timeline:content` 按 content_index 去重。
4. 前端工作台：消息流（Delta 渲染 + 工具卡片）、Editor（文件树+快照内容）、Terminal（流式追加）、Browser-RT（iframe dev 域名）；block 切换写 URL；布局宽度 cookie。
5. 对账回路 + 断线重连 rejoin（照抄调研 §5.3 设计）。
6. 积分账本：每消息 delta_quota 落 ledger；余额条 UI；耗尽 42901 + socket 推送。
**验收（演示路径 1）**：输入"做一个竞速卡丁车游戏…"→ 看到 think 流 + 工具卡片 + Terminal 滚动 + 预览 iframe 出现可玩画面；断网 10s 恢复后消息不丢不重；余额正确扣减；刷新页面完整回放。

### P2 版本发布与托管（3–4 天）
1. 发布 saga：`db_snapshot → build → asset_binding → security_scan(简化) → version_create_notify → quota`，每阶段落 version_stages，失败可重试。
2. `build_docker_image`/静态构建 → 产物入对象存储不可变前缀；Traefik Host 路由 `-vN` 与 `-latest`。
3. 沙箱 sleep/wake：空闲 stop；preview 代理遇 stopped 先 start 再转发（503→wake 体验对齐）。
4. 版本卡片 UI（cover 自动截图：沙箱内 playwright screenshot）、克隆/fork、版本切换、自定义域名（可选）。
**验收（演示路径 2）**：点发布 → saga 阶段实时可见 → 拿到 `https://{uid}-{chat}-1-v1.app.domain` 公网可访问；沙箱休眠后首访自动唤醒；fork 出新 chat 且可继续迭代。

### P3 管理面、监控与多租加固（4–5 天）
1. `apps/admin` 独立前端 + Traefik Host `admin.{ip}.nip.io` 独立入口；业务 bundle 不含 admin 代码；`platform_role` 守卫；`scripts/seed-admin` 创建首个 admin。
2. 管理 API：用户列表/搜索/详情/禁用/启用/套餐额度调整；模型配置 CRUD + 版本化热生效（Redis `config:change` → worker 重载路由表）；全量 `admin_audit`。
3. 监控：各服务 healthz/readyz/metrics(prom-client)；compose monitoring profile（prometheus+cadvisor+node-exporter，grafana 可选）；admin 监控页 = 服务状态表 + 时序图（p95/错误率/队列深度/活跃 round/socket 连接/沙箱池）+ 沙箱明细；PromQL 由 server 代理，Prometheus 不对外。
4. 多租加固复核：RLS 生效验证（漏加 workspace 条件的查询必须被 DB 拒绝）；令牌桶限流；plan 并发上限；沙箱配额复核；admin/业务异源 storage 隔离验证。
5. 性能基线：k6/autocannon 压测 API p95 与 socket 扇出；索引 explain 复核；socket 50ms 合批确认。
**验收（演示路径 3）**：注册新用户 → 业务侧无 admin 入口；admin 独立地址登录 → 用户列表可见该用户 → 禁用后其业务请求被一致拒绝（4403/4401）→ 改模型别名/禁用后新 run 立即生效且审计可查；监控页见 web/server/worker/pg/redis/minio/traefik 状态；`docker stop worker` → ≤15s 状态表变红 + 队列积压上升 → restart 自愈回绿。

### P4 多 Agent 团队 + 深度研究 + 任务卡（4–6 天）
1. 角色注册表（Leader/Researcher/PM/Architect/Engineer/Analyst）+ SOP 分派；role 头像与消息归属。
2. 任务卡（message type=task）：可勾选/可编辑/可 approve，勾选回写影响后续 run。
3. 深度研究模式：Researcher 产出报告 block（Notebook/Markdown）；race mode = 同 prompt N 路并行 + 评分择优（可后置）。
4. 建议 chips（LLM 生成下一步）与 @agent 提及路由。
**验收（演示路径 4）**：team 模式下可见多角色接力与任务卡勾选；DR 模式产出调研报告后再进入开发。

### P5 商业化与协作（3–5 天）
1. plans/entitlements catalog + plan routing；每日免费积分重置；升级页（Stripe 测试模式可选）。
2. workspace 邀请/roles/RBAC batch-check；presence 头像；文件夹/收藏；automations 摘要（LLM 定时）。
3. 公开分享 access_token + Explore 列表 + remix。
**验收**：free 用户触达 workspace/并发限制时 UI 与 API 一致拒绝；viewer 只读；分享链接免登录可看不可改。

### P6 生态与运营（按需，各 1–3 天）
MCP connector 管理、GitHub 导出、Supabase/Stripe Connect、SEO Agent、模板库、analytics 面板、一方埋点代理。
**验收**：每个连接器有"连接→状态→在 run 中可用→断开"四态演示。

---

## 7. 目录结构规划

```
atoms-demo/
├─ CONSTITUTION.md            # 宪法（不可违背）
├─ AGENTS.md                  # agent 协作入口 + rules 索引
├─ rules/                     # 可执行工程规则
├─ docs/research/             # 本报告
├─ docs/plan/                 # 本文
├─ docs/adr/                  # 决策记录（D1–D6 拍板后落 ADR）
├─ apps/web/                  # Nuxt3 业务前端
├─ apps/admin/                # 独立管理前端（独立 Host 入口，platform_role 守卫）
├─ apps/server/               # Fastify + Socket.IO + worker
├─ packages/protocol/         # envelope/事件/zod 契约（单一事实源）
├─ packages/sandbox-driver/   # docker | local-process
├─ packages/ui/               # 组件库（block 卡片/消息/版本卡）
├─ deploy/                    # ECS compose + Traefik + 首验清单
└─ scripts/                   # verify / seed / demo-path
```

---

## 8. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 本机无 Docker，容器链路无法首验 | SandboxDriver 双实现；容器首验放 ECS，`deploy/VERIFY.md` 清单化 |
| 长任务流式丢消息 | 推送+对账双通道为 P1 强制验收项，不做完不算完成 |
| LLM 工具循环失控/烧积分 | round 级 budget（max tokens/max tool calls/超时）+ ledger 预扣 + stop 按钮 |
| 沙箱逃逸/恶意代码 | 容器 no-new-privileges、只读根fs+持久卷、egress 白名单、CPU/内存限额；local-process 模式仅本机开发用 |
| wildcard 证书/域名缺失 | D4 降级路径 nip.io + DNS-01；开发期 hosts |
| 范围蔓延 | 宪法 §变更控制：任何超出当前 Tier 的功能先写 ADR 再动代码 |

---

## 9. 单机 ECS 容器编排部署与公网验收

**结论：单台 ECS 用 Docker Compose 做声明式编排即可满足"容器编排化部署 + 公网地址验收"**；服务全部无状态（状态外置到 PG/Redis/MinIO/卷），镜像与 env 不变即可平迁 k3s/k8s（Traefik 换 IngressRoute）。**已拍板 D8=Compose（ADR-0001）、D4=无域名全站 HTTP+nip.io（ADR-0002）**。

### 9.1 编排拓扑（deploy/compose.yml）
```
ECS (docker compose v2, 网络: edge / internal / sandboxes)
├─ traefik        :80 主站入口 + :8081 webpreview 异源入口（预览/发布，ADR-0012）；docker provider 动态发现
│                 默认→web；PathPrefix(/api,/socket.io)→server；PathPrefix(/admin)→admin
│                 PathPrefix(/preview/{chat})→沙箱容器（不 strip，Vite base 同前缀）
│                 PathPrefix(/pub/{chat}/{v})→server publish-proxy（映射 MinIO 不可变前缀）
├─ web            Nuxt SSR :3000（含 /nodeapi BFF）
├─ server         Fastify API+Socket.IO :8080；publish-proxy 按 Host 从 MinIO 流式读不可变发布产物
├─ worker         BullMQ 消费者（同镜像不同 command）：run 编排/构建/截图/saga
├─ postgres:16    卷 pgdata；仅 internal 网络
├─ redis:7        卷 redisdata（appendonly）；仅 internal
├─ minio          卷 miniodata；buckets: files/covers/publishes；仅 internal
├─ admin          独立管理前端 :3001；PathPrefix(/admin)，base=/admin/；platform_role 守卫
├─ prometheus     monitoring profile；仅 internal；scrape 15s / 保留 7d / 内存限额
├─ cadvisor + node-exporter   容器/宿主指标（含动态沙箱容器）
├─ grafana        可选子 profile；独立登录；仅运维深度排查
└─ 沙箱容器(动态)  server/worker 经挂载的 /var/run/docker.sock 创建兄弟容器（DooD）：
                  网络 sandboxes + traefik labels Host({cluster}-{chat}-preview.app.domain)
                  cpu/mem 限额、no-new-privileges、独立持久卷；sleep=stop / wake=start
```
- **DooD 而非 DinD**：沙箱是宿主 Docker 的兄弟容器，Traefik 通过 docker provider 自动发现其 Host 规则；避免 DinD 的存储/性能/安全坑。docker.sock 只挂给 server/worker，且二者不对外暴露管理面。
- **发布产物不建容器**：`-vN/-latest` 子域名由 server 的 publish-proxy 按 Host 头从 MinIO 读不可变前缀 → 发布链接不受沙箱 sleep 影响（对齐 atoms prod 休眠仍 200 的实测行为）。
- 健康检查 + `restart: unless-stopped` + 卷持久化 → ECS 重启后全栈自愈；镜像打 git tag，回滚 = `compose pull <tag> && up -d`。

### 9.2 ECS 规格建议（购置清单）
**推荐档：8vCPU/16GB 通用型（g7/g8y/u1）+ 系统盘 40G ESSD + 数据盘 100G ESSD + 固定公网 IP（EIP）+ 按量流量峰值 100Mbps + Ubuntu 22.04 LTS + 境外 region（免备案）**。
**已定档（用户选定，ADR-0007）：4C8G 预算档 + 国内 region + IP 直连路径前缀**；生效配额：沙箱并发 2 / 构建 1 / 活跃 round 10 / 注册 50；swap 4G；prometheus 3d/300M。下表保留作升配参照。

| 档位 | 规格 | 并发能力（默认配额下） | 适用 |
|---|---|---|---|
| 预算档 | 4C8G + 100G 数据盘 | 注册 50 / 活跃 round 10 / 沙箱并发 2 / 构建并发 1 | 单人验收演示够用；构建与双沙箱同时发生时内存余量 <1G |
| **推荐档** | 8C16G + 100G 数据盘 | 注册 200 / 活跃 round 30 / 沙箱并发 6 / 构建并发 2 | 面试演示 + 多人同时验证 + 压测余量 |
| 压测档 | 8C32G + 200G 数据盘 | 沙箱并发 12+ / 构建 4 | 仅当要做沙箱池化/容量演练 |

内存预算（实测口径为限额之和，非平均值）：
| 组件 | 限额 |
|---|---|
| OS + Docker daemon | 0.9G |
| postgres / redis / minio | 0.6 / 0.3 / 0.3G |
| traefik / web / server / worker | 0.1 / 0.4 / 0.3 / 0.3G |
| prometheus + cadvisor + node-exporter | 0.6G |
| **基线小计** | **≈3.8G** |
| 活跃沙箱（dev server） | 0.8G × 并发数 |
| 构建峰值（vite/esbuild，沙箱内） | 2.0G × 构建并发 |

→ 8G：3.8 + 2×0.8 + 1×2.0 = 7.4G（余 0.6G，紧）；16G：3.8 + 6×0.8 + 2×2.0 = 12.6G（余 3.4G，稳）。
CPU：单构建峰值 2–4 核 → 4C 档构建并发必须 1；8C 档可 2。LLM 推理为出站 HTTPS 调用，不占本机算力，**无需 GPU**。

购置与系统细节：
- **region/备案（关键）**：nip.io 属未备案域名，国内 region 的 80 端口可能被备案拦截 → **推荐境外 region（新加坡/东京等）**，nip.io 全形态可用；若坚持国内 region：需已备案域名，或降级为 `http://{ip}` 主站 + 路径前缀预览（放弃子域名形态，需新 ADR）。
- **固定公网 IP（EIP）**：nip.io 主机名内嵌 IP，IP 变动会使全部验收链接失效 → 必须固定。
- **带宽**：按量流量、峰值 100Mbps。发布产物由同机 publish-proxy 流式出口，固定 5Mbps 会成为预览加载瓶颈；演示流量小，按量费用低。
- **磁盘**：Docker `data-root` 迁到数据盘（镜像+沙箱卷+MinIO 增长快）；每日 `image prune` + 每周自动快照；ESSD Entry/PL0 即可，无需 PL1。
- **OS**：Ubuntu 22.04 LTS（docker 官方源装 compose v2）；8G 档可选 4G swapfile（swappiness=10）作 OOM 保险，16G 档不需要。
- **升配路径**：按量实例可直接变配；包月升配需停机窗口 → 演示期建议按量或短包月。
- 成本量级（**估算，以控制台实时价为准**）：4C8G 包月约 ¥200–400/月、8C16G 约 ¥400–800/月；100G ESSD Entry 约 ¥30–50/月；按量流量演示期通常 <¥20/月；抢占式/新人优惠可再降。
- 安全组只开 **80**（全站 HTTP，不开 443）；22 限用户 IP；PG/Redis/MinIO/traefik dashboard 一律不暴露公网。
- secrets（DB 密码、MinIO key、DashScope key）走 ECS 上的 `.env`/secret 文件，权限 600，不进仓库。
- **HTTP 明文代价（ADR-0002，用户知情选择）**：仅演示用途、仅一次性假账号假数据；登录凭据/Bearer 可被嗅探，禁止录入真实数据。DashScope key 仅存服务端、出站 HTTPS。非安全上下文（http 非 localhost）下 `getUserMedia`/`navigator.clipboard`/service worker 不可用 → 前端按 `isSecureContext` 隐藏或回退（rules/frontend.md）。

### 9.3 公网验收地址（IP 直连 + 路径前缀，全站 HTTP，ADR-0007）
```
主站/工作台   http://{ecs_ip}/
管理入口      http://{ecs_ip}/admin/               （独立应用，platform_role 守卫）
dev 预览      http://{ecs_ip}:8081/preview/{chat_id}/    （异源入口 ADR-0012；沙箱休眠时 wake 后 200）
发布版本      http://{ecs_ip}:8081/pub/{chat_id}/v1/     （不可变，永久可访问）
latest 别名   http://{ecs_ip}:8081/pub/{chat_id}/latest/
旧链接兼容    http://{ecs_ip}/preview|pub/…  —301→  :8081（ADR-0012）
```
base 注入硬约束：web=/、admin=/admin/、沙箱 Vite=/preview/{chat}/、发布构建=/pub/{chat}/{v}/（含 HMR 与资源路径）。与 atoms.dev 子域名形态不同构，演示话术需声明。验收交付：主站地址 + admin 地址 + 一条已发布项目的公网链接 + deploy/VERIFY.md 记录，并声明"HTTP 演示环境"。

### 9.4 首验清单（deploy/VERIFY.md，P0 创建）
1. `docker compose up -d` → 全服务 healthy；2. 注册/登录/envelope 错误码抽查；3. 演示路径 1（闭环+断线对账）；4. 发布 saga → curl 发布链接 200 + 浏览器截图；5. 沙箱 sleep→首访 wake 计时；6. `reboot` 后自愈复查；7. 回滚演练一次。每步记录命令与输出摘要。

---

## 10. 本机测试模式（Windows，当前无 Docker）

| 模式 | 做法 | 能验证 | 不能验证 |
|---|---|---|---|
| **L1 全同构（已选定，ADR-0003）** | 安装 Docker Desktop（WSL2 后端）→ `docker compose -f deploy/compose.dev.yml up`；沙箱走本机 docker；预览用 `*.localhost`（原生解析 127.0.0.1，http 即可） | 与 ECS 完全同构：容器沙箱、Traefik 路由、sleep/wake、compose 自愈 | 公网 nip.io 路由与明文环境行为（留 ECS 首验） |
| **L2 免安装（降级保留）** | ECS 先起 `--profile infra`（pg/redis/minio）；本机 `ssh -L 5432:localhost:5432 -L 6379:... -L 9000:...` 隧道；`pnpm dev` 跑 web+server；沙箱用 local-process | 业务闭环、流式/对账、账本、UI 全链路 | 容器隔离、Traefik、sleep/wake、compose（这些留 ECS 首验） |

L1 安装清单（P0 开工时执行，执行前提示重启/管理员授权）：
1. `wsl --install`（如未启用）→ 按提示重启；2. 安装 Docker Desktop 并选 WSL2 后端；3. 判据：`docker version`、`docker compose version`、hello-world 容器跑通；4. `compose.dev.yml` 起栈，沙箱并发 1/构建并发 1；5. 更新 rules/verification.md 的本机事实节。
安装完成前不得宣称本机已验证容器行为；安装失败回退 L2（ADR-0003 既定路径）。

---

## 11. 拍板清单（回复即可开工）

- D1 栈：A / B
- D2 沙箱：A（ECS Docker）+ local 降级 / 仅 B
- D3 实时：A（Socket.IO 对齐）/ B（SSE）
- D4 地址形态：**已定 = 国内 region + IP 直连 + 路径前缀 + 全站 HTTP（ADR-0007，取代 0002 的 nip.io 形态）**
- D5 模型：百炼 qwen 目录 / 其它
- D6 首期 Tier：T1 / T2 / T3
- D7 本机测试：**已定 = L1 装 Docker Desktop（ADR-0003）**
- D8 编排：**已定 = Compose（ADR-0001）**
- D9 ECS 规格：**已定 = 4C8G + 100G ESSD 数据盘 + 固定 EIP + 按量 100M + Ubuntu 22.04 + 国内 region（ADR-0007）**

---

## 12. 横切设计索引（多租 / 扩展 / 性能 / 管理 / 监控）

细节以 ADR 为准，此处为索引与落地时点：

| 主题 | 决策文档 | 落地时点 |
|---|---|---|
| 管理面分离（独立应用/入口/平台角色/审计/模型配置热生效） | [ADR-0004](../adr/0004-admin-plane-separation.md) | P0 角色字段与 4403；P3 全量 |
| 监控面（healthz/readyz/metrics + Prometheus/cAdvisor + admin 看板） | [ADR-0005](../adr/0005-monitoring-plane.md) | P0 探针与指标埋点；P3 看板与 profile |
| 多租三层锁（应用 scoping + RLS + 异源入口）、噪声邻居限流/配额 | [ADR-0006](../adr/0006-tenancy-scale-performance.md) | P0 RLS+限流；P3 复核 |
| 扩展路径（无状态副本 → worker 扩缩 → 沙箱池化 docker-remote → pgbouncer/分区 → OSS） | ADR-0006 §3 | 接口 P0 定死，实现按需 |
| 性能 SLO（API p95<300ms、socket<500ms、冷唤醒<8s、发布<60s、LCP<3s）与压测 | ADR-0006 §4 | P3 压测验收 |

关键默认值（改动需 ADR）：free/pro/max 活跃 round 并发 1/2/4；全局构建并发 2（**4C8G 已定档生效 1**）；沙箱并发 **4C8G 档 2**；沙箱 cpu 1.0/mem 1.5G（构建期 2.5G）/pids 256、空闲 10min sleep；API 限流 per-user 60/min、per-workspace 300/min。round 预算 max_tool_calls=80 / wall_clock=25min（ADR-0011 修订）/ max_output_tokens=**131072**（修订 3，覆盖满修复轮）；模型组合 **talk=qwen-max / builder(工程师+测试)=qwen3.8-flash+thinking（thinking_budget 4096）**（config.ts 默认 + .env，ADR-0011 修订 2/3）；LLM 计量 prompt 5 quota/token、completion 10 quota/token（orchestrator.ts，1 credit=1e5 quota）；free 每日 **100 credits** / pro 300 / max 1000（修订 3，演示环境慷慨档；简单轮 ~4-5 credits、满修复轮 ~18 credits）。

---

## 13. 进度日志

- 2026-11-27：调研/宪法/rules/方案交付；D1–D9 全部拍板（ADR-0001…0008）。
- 2026-11-27：**P0 代码骨架完成**：monorepo（web/admin/server/protocol/sandbox-driver）、envelope+错误码+zod 契约+socket 事件+timeline 去重规则（11 契约测试）、注册/登录/Bearer/租户头/RBAC/4403/Redis 令牌桶/审计/模型配置热生效接口/ops 探针与 metrics、0001 迁移（含 RLS 与索引）、seed-admin、compose/compose.dev/Dockerfiles/traefik 路由/prometheus/VERIFY 清单。`pnpm verify` 全绿（5 包 typecheck + 18 测试 + lint）。
- 2026-11-27/28：**P0 本机 L1 集成验证完成**：WSL 3.0.5 + Docker Desktop 29.9.3 安装（hello-world 通过）；镜像源限速/MinIO 官方镜像下架（ADR-0009 改 Chainguard）/Docker 29 API 兼容（Traefik v3.6）等障碍处置完毕；10 容器起栈 + 迁移 + seed-admin；VERIFY §2 断言 **11/11 PASS**（公网路径）、RLS 跨租读写拒绝、探针 503 自愈、Prometheus 4 targets up、监控停/起自愈。集成暴露并修复 7 个缺陷（Fastify5 装饰器/pg int8/唯一冲突 500/:id 校验/RLS 保留字/readyz 挂起/nginx alias）。证据：docs/evidence/P0-verify.md。未验证：浏览器 UI 实测（MCP 断连）、ECS §4 韧性项。
- 2026-11-28：**P1 完成（协议级验收 16/16 PASS）**：契约（run/wallet/chat:update/对账 since_id+revision）、SandboxDriver 双实现 + Vite/React/Tailwind 模板镜像、run-orchestrator（round 状态机/工具循环/落库→推送→回 LLM/预算/stop/ledger 同事务扣减）、chats/messages/block-timelines/wallet/wake/preview 路由、Nuxt 工作台（Pinia stores + socket join/rejoin + 对账回路 + 消息流/工具卡/Editor/Terminal/预览 iframe）。演示路径 1 卡丁车 prompt 64s 闭环、preview 200、断线 10s 对账不丢不重、stop/刷新回放全过；`pnpm verify` 全绿。证据：docs/evidence/P1-verify.md。未验证：UI 视觉实测（MCP 断连，待人工体验）、HMR ws 显式断言、local-process 运行时、空闲 sleep（P2）。
- 2026-11-28：**P2 完成（协议级验收 14/14 PASS + 休眠唤醒实测）**：发布契约（六阶段 saga/stage 推送）、MinIO 产物托管（不可变前缀 + latest 解析 + immutable 缓存）、/pub 公网代理（根路径）、发布 saga worker（build 自愈/二进制 base64/简化安检/cover chromium 截图/quota 扣减）、fork（二进制安全复制 + Traefik 就绪探针）、空闲 10min sweeper + wake 回路、版本卡 UI/预览源切换/发布与 fork 按钮。演示路径 2：发布→阶段实时可见→/pub/{chat}/v1/ 与 latest 200→休眠后 wake 恢复 200→fork 续迭代。`pnpm verify` 全绿。证据：docs/evidence/P2-verify.md。未验证：UI 视觉、retry 自然失败场景、自定义域名（可选）。
- 2026-11-28：**P3 完成**：UI 视觉实测补齐（browser-use：注册→工作台流式→工具卡→可交互预览→发布版本卡→公网页→Fork→admin 全功能；修复 msg:update 缺 action_datas/余额不刷新/rounds 统计查询 3 缺陷）；监控全量（PromQL 白名单代理 series + rounds/ledger/queue 埋点 + 沙箱明细 + admin sparkline 图表）；多租复核 5/5（跨租 4403/RLS 裸查 0 行/并发 429/沙箱限额 inspect/storage 命名空间）；性能基线达标（API p97.5=72ms、pub p97.5=28ms、socket 扇出 0ms、合批 215ms、索引 explain）。`pnpm verify` 全绿。证据：docs/evidence/P3-verify.md。
- 2026-11-28：**P4 完成（协议级 9/9 PASS + 浏览器实测）**：角色注册表与 SOP 流水线（full: Leader 任务卡→DR Researcher 报告/Notebook→Engineer 工具循环（任务状态注入）→Analyst 评审+建议 chips；lite: Engineer；@Role 单角色路由）、任务卡勾选/确认回写影响后续 run、建议 chips 点击填入、@提及菜单、模式/DR 创建开关。修复 msg:update 缺 type 致任务卡不渲染等 3 缺陷。`pnpm verify` 全绿。证据：docs/evidence/P4-verify.md。race mode 按 plan 后置；PM/Architect 预留。
- 2026-11-28：**P5 完成（协议级 14/14 PASS + 重置幂等 + 浏览器实测）——T3 全核心范围 P0–P5 交付完毕**：plans catalog/每日免费额度幂等重置/demo 升级（ADR-0010 裁剪 Stripe/folders/automations）、邀请/接受/成员角色、RBAC batch-check、viewer 只读、presence 广播与头像、分享开关 + /share 免登录只读页 + Explore + remix、login?invite 链路。验收三条全过（free 限制一致拒绝/viewer 只读/分享可看不可改）。`pnpm verify` 全绿。证据：docs/evidence/P5-verify.md。
- 2026-11-28：**Q1 质量修复完成**（用户手测反馈驱动）：平台 UI 设计体系重构（全局样式污染根除/深色编辑器/任务卡布局/全宽工作台/卡片化页面）；生成可玩性根因链修复（DashScope 静默空响应三触发点：32k 窗口数学/末条 user turn/旧 tool 序列摘要化；截断分块；hadText 逻辑 bug；叙述-only nudge）；smoke 升级 gameplay 感知自检闭环；卡丁车 round 43 真实可玩（HUD 计时推进+canvas 变化，截图 docs/evidence/kart-gameplay.png）。`pnpm verify` 全绿。证据：docs/evidence/Q1-verify.md。
- 2026-11-28：**ADR-0011 模型调用策略落地并对照验证**：用户 Qoder 直连对照实验归因（思考关闭/盲写/输出窗口压缩/预算墙/截断）→ Engineer 改 qwen-plus+thinking、沙箱文件状态注入、15min/80 工具、16384 输出、16000 截断；同提示词首轮自主生成成功（零红卡零干预），质量达参考实现级。证据 Q1-verify.md §8。
- 2026-11-28：**ECS 公网首验交付完成（8.133.250.15）**：Alinux3 + Docker 26 + 4G swap；授权 mirrors（阿里云加速器+1ms.run+daocloud）；10 容器起栈+迁移+seed；公网断言 p0 11/11、p1 16/16、p2 14/14；韧性演练（停/起、回滚 tag、reboot 自愈、prune cron）全过。证据 docs/evidence/ECS-verify.md。安全待办：轮换 root 密码/改密钥、22 收紧。
- 2026-11-28：**Q3 agent 文档接力重构上线（本地+公网验证）**：参考 AgentStudio 重构为 pm→arch→design→code→test 五角色文档接力（System+User 两条消息、上游产物文档注入、无对话历史）；输出契约（PRD 首行标题→自动命名 / VERDICT: PASS/FAIL 首行解析）；单文件自包含 HTML 产物；Tester 静态审查+smoke 双信号→修复环≤3；per-role temperature（0.2–0.6）；builder max_tokens 顶格 16384+**截断续写**（finish=length 时接续输出，长产物不硬切）；前端角色/PRD/方案/原型/VERDICT 徽章+流式。验证：本地 VERDICT PASS 0 修复；公网 VERDICT PASS 1 修复，同提示词产出全新形态（多人对战/匹配/定制/排行榜/地图编辑器，24 按钮 DOM 游戏），同质化问题根除。证据 Q1-verify.md §10。
- 2026-11-28：**计价下调（用户要求让免费用户多跑）**：LLM 费率 20/60 → **5/15**（÷4），free 每日 15→**20 credits**；单轮管线成本约 24.5→**~6 credits**，free 用户每日可跑 3 轮+。发布仍 0.5 credit/次。plan §12 常量已同步。
- 2026-11-28：**Q5 模型组合与计价 v2（用户拍板）**：用户指出 Qoder 同 key 可用"qwen max 4"后探针复核（ADR-0011 修订 2）推翻"接入档位"假设——同 key 上 qwen4-max/3.8-max/3.7-max 全带思考（老 qwen-max 别名才是无思考/8192/32k 那档），qwen4-max 窗口 983k tokens。用户选定 **qwen-max(talk) + qwen3.8-flash(builder)** 组合 + 计价 v2（completion 15→10 quota/token、free 20→15 credits，目标 15 credits 跑 2 个简单项目）。落地中发现 flash **思考失控**（简单请求思考 5,225 tokens/46s、思考不计入 max_tokens 单独计费，单次代码生成烧穿 65536 round 输出预算）→ 实测 DashScope `thinking_budget` 整数参数有效（6 倍提速）→ 新增 LLM_ENGINEER_THINKING_BUDGET=4096。最终公网复验（round 16）：10min/3 修复/9.6 credits/钱包 1.5M→538k；**最终产物 smoke 实测可玩**（修复 3 已修好，输出预算恰在最终 verdict 前耗尽致 round 标记 FAIL，产物真实状态优于标记）；简单轮 4-5 credits → 15 credits 可跑 2-3 个简单项目，达标。旧 API key 实测仍可用未更换。证据 docs/evidence/Q5-verify.md。
- 2026-11-28：**Q6 放宽（用户拍板）**：round 输出预算 65536→**131072**（原上限恰在满修复轮最终 verdict 前耗尽，Q5 复验可玩产物被误标 FAIL）；免费额度 15→**100 credits/日**（pro/max 阶梯同步 300/1000）。`pnpm verify` 全绿；公网复验见 Q5-verify.md §5。
- 2026-11-28：**Q7 工作台呈现 + smoke 假阴性修复（用户公网实测驱动）**：用户贪食蛇实测暴露 round 19 failed 无提示（流中断误分类 internal_error）+ 代码刷对话/编辑器空/预览空。修复：code 消息紧凑卡、编辑器由消息流实时上屏、round 失败/预算截停落 System 错误卡、`/^llm/` 统一分类；**smoke 首按钮 bug**（只查第一个 button，设置齿轮排在开始键前 → 菜单游戏从未启动 → "gameplay frozen" 假阴性 → 满修复轮烧 credits 修不存在的 bug）——改全按钮扫描+HUD 正则放宽，热拷实测 round 20 贪食蛇 **ok=true 可玩**（此前 FAIL×4），当日 frozen 类 FAIL 统计失真。atoms-sandbox 镜像重建。key 策略：旧 key 为主（round 20 验证可用），新 key 备用。证据 Q5-verify.md §6。
- 2026-11-28：**Q7 续 · block_timeline 持久化缺失修复（用户二轮实测）**：Q3 重构后 writeArtifact 只写 tool_actions+socket 事件、漏写 block_timeline 表（刷新后编辑器/产物判定数据源为空）→ 预览守卫把有产物 chat 误判"无产物"（用户所见"预览全白"）。修复：writeArtifact UPSERT block_timeline（index=0 单行全量 content）+ 历史产物回填，浏览器实测 iframe/vite 恢复。"生成中对话框消失"未复现，判定为跨部署旧 JS chunk 404 崩页（硬刷新解决）。教训：部署重启打断在途 round（round 22 internal_error）。证据 Q5-verify.md §7。
- 2026-11-28：**Q9 React 产物模式上线（面试官问"能否支持 React"后按评估 4 小时落地）**：产物契约 ```html→```jsx（单组件 src/App.jsx，模板 main.jsx 挂载 + vite HMR + Tailwind）；writeArtifact 写 App.jsx 并还原模板入口 index.html（旧自包含产物会绕过 React 链路）；完整性校验改括号配平+export default；smoke 捕 vite error overlay；修复根因清单 React 化（useEffect/rAF/依赖数组）；前端紧凑卡/编辑器实时上屏读 metadata.artifact。公网同 prompt（贪食蛇）实测 **VERDICT PASS / 0 修复 / 1.8 credits / 5.5 分钟**（HTML 满修复轮为 9-13 credits），React 游戏可玩（q9-react-snake-playable.png）；发布链路零改动（publisher 本就沙箱内 vite build）。README 同步评估→落地叙事。
- 2026-11-28：**Q4 公网复验暴露并修复 3 个管线缺陷（ADR-0011 修订）**：①清扫器只认预览流量的 last_active_at，在途 round 的沙箱 10min 即被睡 → writeArtifact/smoke 撞 409、round failed(internal_error)（公网 round 11/12 双双殒命，含用户贪食蛇实测）；②预算检查只在 pm/arch/design 后执行，修复循环可绕过墙钟无限跑；③max_tokens 截断产物闭合 ``` 围栏但 HTML 不完整仍落盘（vite EOF-in-text → 预览 500，并覆盖上轮完整版本）。修复：清扫 SQL 排除 queued/running round、流水线 exec 前刷 last_active_at、修复循环内补 isStopped、墙钟 15→25min、isCompleteHtml 截断防线。三轮公网复验（round 11/13/14）逐项验证修复生效；round 14 completed 20min/3 修复/13.9 credits，产物完整但 smoke 实测 gameplay frozen → Tester FAIL 判定与地面真相一致（质量闸门正常，qwen-plus 首轮质量稳定性为遗留项）。证据 docs/evidence/Q4-verify.md。
- 2026-11-28：**Q13 ECS 全接口 500 应急修复（用户报障）**：根盘 40G 被 Docker 构建缓存累积占满（builder 13.15GB）→ postgres unhealthy + redis MISCONF 拒写 → 所有 DB 接口 500（envelope 50001）。经授权 `docker builder prune -af` + `container prune`（卷与 atoms-*:latest 不动）释放 13.3GB → postgres 自愈；公网 login/user-detail/explore/chats 复测全 200；用户在途"2048 游戏" round 31 产物无损。
- 2026-11-28：**Q14 演示账号访问码（用户拍板最小方案）**：免注册一键入口收进带 token 的演示链接（防公网扫描直登烧百炼额度）——loginSchema 增可选 `access_token`；服务端配置 `DEMO_ACCESS_TOKEN` 后演示账号登录必须持码（明文密码在手也 403）；登录页仅 `?t=`（或本机已存）才显示"一键进入"按钮；注册/普通登录/后续流程零改动。未做：全局 API 门禁（用户明确不要）。
- 2026-11-29：**Q15 测试反馈四缺陷修复（用户手测驱动）**：①样式护栏——`guardFiles` 强制 index.css 保留 `@import "tailwindcss";`、过滤 index.html 防覆盖模板入口，smoke 增 preflight 探针；②需求保真——用户原话注入 code/test/修复轮，PM 保留原话措辞、Tester 逐条核对需求覆盖（实测任务应用生成 PriorityFilter 组件、Tester 明确"筛选非排序"）；③编辑态版本恢复——发布增存源码快照（files 桶 sources/ 前缀）+ `POST versions/{v}/restore` + 前端恢复按钮（实测漂移后回灌 11 文件）；④预览异源隔离（ADR-0012，用户拍板独立端口）——preview/pub 迁 :8081、:80 301 保旧链接、iframe 跨源 SecurityError 实测阻断读主站凭据。附带修复 smoke 对非游戏应用 "gameplay frozen" 假阴性（按 SANDBOX_KIND 跳过画面推进断言）。`pnpm verify` 全绿；证据 docs/evidence/Q15-verify.md。ECS 公网复验全过（:80 旧链接 301、:8081 预览/发布 200、旧沙箱入口标签自动迁移、iframe 跨源 SecurityError、restore 回灌 16 文件）。
- 待办：P6 生态运营按需；生产化后置项（HTTPS/域名、Stripe、coder key）见 ADR-0010/0011。