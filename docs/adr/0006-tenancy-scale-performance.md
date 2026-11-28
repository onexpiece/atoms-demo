# ADR-0006 · 多租隔离、扩展路径与性能预算（横切设计基线）

- 状态：accepted
- 日期：2026-11-27
- 触发：用户新增需求（多租/多用户、扩展性、性能）

## 背景
平台面向多用户多 workspace；单机 ECS 起步但架构不得锁死单机。需要现在就把隔离、限流、扩展接口与性能预算定下来，而不是事后补。

## 决策

### 1. 多租隔离（三层锁）
- 应用层：所有业务查询强制 workspace 上下文（`X-Workspace-Id` + 成员校验），repository 层无"裸查全表"入口。
- 数据库层：核心表（chats/messages/tool_actions/block_timeline/versions/ledger_entries/file_snapshots）启用 **PostgreSQL RLS**，事务内 `SET LOCAL app.current_workspace = '{id}'`；平台 admin 走显式 `BYPASSRLS` 专用角色且仅 admin 命名空间使用。应用漏加条件时 RLS 兜底。
- 入口层：admin 与业务异源（ADR-0004）；沙箱容器独立网络 + 独立卷，跨 chat 不可互访。

### 2. 噪声邻居控制
| 维度 | 机制 |
|---|---|
| API | Redis 令牌桶：per-user 60 req/min、per-workspace 300 req/min（admin 另计） |
| 运行 | plan 并发上限：free 1 / pro 2 / max 4 活跃 round；全局构建并发 2（4C8G 档 1） |
| 沙箱 | 每容器 cpu 1.0 / mem 1.5G（构建阶段临时提限 2.5G）/ pids 256 / egress 白名单；空闲 10min sleep |
| LLM | round 预算（token/工具次数/墙钟）+ 预扣 quota，超限即 stop |
| 存储 | per-user 磁盘配额（对齐 atoms disk_quota_exceeded）+ MinIO 生命周期清理孤儿快照 |

### 3. 扩展路径（接口现在定，实现按需启用）
| 阶段 | 动作 | 前提接口 |
|---|---|---|
| 单机（现在） | compose 全栈 + DooD 沙箱 | SandboxDriver=`docker-local` |
| 服务横向 | web/server 多副本（traefik 负载均衡）；worker 独立扩缩 | 无状态 + Socket.IO Redis adapter + BullMQ 已具备 |
| 沙箱池化 | 沙箱迁独立节点：SandboxDriver=`docker-remote`（docker API over mTLS 或节点 agent） | driver 接口不变，调度器按节点容量选点 |
| 数据层 | pgbouncer 连接池 → 读副本 → messages/ledger 按月分区 | repository 不写跨分区 join |
| 对象存储 | MinIO → 阿里 OSS（S3 兼容接口不变） | storage 接口已抽象 |

### 4. 性能预算与 SLO（验收用 k6/autocannon 实测）
| 指标 | 目标 |
|---|---|
| 非 LLM API p95 | < 300ms（50 并发用户） |
| socket 事件端到端 | < 500ms（落库→客户端渲染） |
| 消息流渲染 | 增量合批 50ms flush；timeline 按 content_index 去重；列表虚拟滚动 |
| 预览冷唤醒 | < 8s（wake→dev 200）；chat 打开即预热 |
| 发布 saga | 小型应用 < 60s |
| 首屏 | LCP < 3s（组件级 css + SSR） |
| 容量基线 | 4C8G：50 注册用户 / 10 并发活跃 round / 沙箱并发 2；8C16G：×3 |

### 5. 索引与查询纪律
- messages(chat_id, id)、messages(round_id)、tool_actions(message_uuid)、block_timeline(chat_id, index)、versions(chat_id, version)、ledger_entries(user_id, created_at)、chats(workspace_id, updated_at)。
- 禁止 N+1：RBAC 用 batch-check；列表页 summary 用 automations 物化而非实时 LLM。
- 分页统一 cur_page/page_num；深分页改 keyset（id < last_id）当 page_num > 100。

## 理由
隔离与限流是"多用户"的底线而非优化项；扩展接口前置避免后期重构 repository/driver；SLO 让"性能考虑"变成可验收数字而非口号。

## 后果
- P0 即落 RLS 迁移与令牌桶中间件（不是 P3 才补）；P3 做加固复核与压测。
- metrics 禁止高基数 label；压测脚本进 scripts/，作为 P3 验收项。
- 任何突破并发/配额默认值的改动需 ADR。