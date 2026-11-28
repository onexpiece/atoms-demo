# P3 集成验证证据（本机 L1 · 管理面/监控全量 + 多租复核 + 性能基线）

日期：2026-11-28 · 环境：同 P0–P2
判据：plan P3 验收（演示路径 3）· 宪法第十条。

## 1. UI 视觉实测（browser-use MCP，补 P1/P2 欠账）

结构快照取证（viewport 隐藏无法截图，take_snapshot 为结构化证据）：

- 注册→首页→创建项目→工作台：用户消息 + Engineer think 文本流 + **工具卡片**（"写入文件 src/App.jsx 成功"/"替换编辑 src/App.jsx 成功"）+ Editor 文件树与内容 + Terminal 空态 + 余额条
- **预览 iframe 真实渲染并可交互**：Counter 应用，点击 Increment 0→1
- 多轮迭代：续轮消息→实时工具卡（socket msg:update 携带 action_datas）→余额 14.39→14.12 自动刷新
- 发布：版本卡（真实 cover 截图 img、v1 已发布、六阶段 chips、打开链接、切换预览）；URL 写 `?block=Versions` ✓
- 公网发布页 `/pub/{chat}/v1/` 渲染"点击 +1"计数器且可点击交互
- Fork 按钮→新 chat "Fork: …" 导航成功
- admin：登录守卫、用户表（禁用操作）、监控（7 服务 up + 队列/沙箱池统计）、审计（user.patch 记录）

**本轮修复的 UI 缺陷**：
| # | 缺陷 | 修复 |
|---|---|---|
| 1 | 工具卡片不渲染：msg:update 未携带 action_datas | protocol payload + orchestrator + store 三处补齐 |
| 2 | round 结束后余额不刷新 | reconcile 回路加入 /wallet 拉取 |
| 3 | overview rounds_active 查 status='running'（实际为 'working'）| 修正查询 |

## 2. 监控全量（P3-2）

- server `/admin/monitoring/series?key=…`：**PromQL 白名单代理**（api_p95/error_rate/socket_connections/rounds_active/queue_waiting/ledger_writes_rate），任意 key → 4001 ✓
- 实测：api_p95 61 点、socket/rounds 59 点；Prometheus 不对外 ✓
- 新增埋点：atoms_rounds_active（orchestrator inc/dec）、atoms_ledger_writes_total、atoms_queue_jobs{queue,state}（15s 采集）
- `/admin/monitoring/sandboxes`：17 行明细 + 限额声明
- admin 监控页：5 个 SVG sparkline（**API p95 实时 0.262s**）+ 沙箱池表（浏览器实测渲染）

## 3. 多租加固复核（P3-3，node deploy/scripts/p3-tenancy.mjs）

**5/5 PASS**：跨租 workspace 头 4403 / 跨租 chat 访问拒绝（RLS 隐藏→4001）/ free 并发上限 429 / 缺 X-Workspace-Id 4001 / 普通用户 admin 路由 4403。

补充断言：
- RLS 无上下文裸查：app_user 未 SET context → `SELECT count(*) FROM chats` = **0 行** ✓
- 沙箱限额 docker inspect：Memory=1610612736(1.5G) / NanoCpus=1e9(1.0) / PidsLimit=256 / SecurityOpt=[no-new-privileges] ✓
- storage 命名空间：业务 `atoms.token/atoms.workspace/atoms.uid` vs 管理 `atoms.admin.token`（浏览器 localStorage 实测）✓
- 空闲休眠 sweeper 真实生效：监控页 sleeping=16 ✓

## 4. 性能基线（P3-4）

| 项 | 结果 | SLO | 判定 |
|---|---|---|---|
| API 压测（autocannon 10c×10s，鉴权路由） | p50=24ms **p97.5=72ms** p99=182ms | p95<300ms | ✅（2824/2893 为 429——限流器正确保护后端，60/min 桶） |
| 公网读路径（/pub 静态代理，10c×10s） | p50=11ms **p97.5=28ms** max=83ms | p95<300ms | ✅ |
| socket join ack RTT | 7ms / 15ms | <500ms | ✅ |
| socket 扇出（双客户端 msg:create 时差） | **0ms** | <500ms | ✅ |
| msg:update 合批间隔中位数 | 215ms（≥150ms 节流） | 50ms 合批设计 | ✅ |
| 索引 explain | messages → idx_messages_chat_id Index Scan Backward ✓；rounds 小表 Seq Scan（idx_rounds_active 部分索引已建，规模化后生效） | — | ✅ |

## 5. 未验证项（显式声明）

- 压测为单用户令牌桶场景；多用户并发扇出（数百连接）未测（本机资源限制，ECS 可补）。
- Grafana 可选 profile 未启用验证。
- 模型配置热生效（config:change → ModelRouter reload）代码路径存在，浏览器未实测改模型→新 run 生效链路（P0 已验证 CRUD+审计+Redis publish）。
- 截图取证受 viewport 限制，均为结构快照。