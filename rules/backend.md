# Rules · 后端（apps/server）

适用：Fastify + Socket.IO + BullMQ + PG + Redis。上位法：CONSTITUTION 第三至八条。

## API 契约
- 统一 envelope `{code,message,data,now_ts}`；错误码：0 成功 / 4401 未授权 / 4001 参数或租户头缺失 / 4403 权限不足 / 42901 quota 耗尽 / 429 限流 / 50001 内部。
- 鉴权只认 `Authorization: Bearer`；workspace 作用域接口强制 `X-Workspace-Id` 并校验成员关系。
- RBAC 服务端判定，权限点字符串：`chat:read/chat:write/chat:delete/deployment:read/deployment:manage`；提供 batch-check。
- 分页统一 `cur_page/page_num`，响应 `{total,data_list,has_more}`。

## 事件日志与运行状态机
- 提交 prompt = 创建 round（round_id + attempt），入队 BullMQ；消息只追加。
- 状态机：`queued → running → (stopped|failed|completed)`；stop 必须中断工具循环并落 `reason=user_stop`。
- 每 round 预算：max_tokens / max_tool_calls / wall_clock；超限落 `reason=budget_exceeded` 并推送。
- 工具执行结果先落 `tool_actions` + `block_timeline`，再推 socket，再回 LLM；顺序不可颠倒（保证对账可重建）。

## 实时网关
- Socket.IO websocket-only；连接鉴权 query token；房间 `chat:{chat_id}`；join/leave + `join_chat_ack{ok,code}`。
- 推送事件名与 payload 来自 protocol；跨进程用 Redis adapter/pubsub，禁止进程内存广播。
- 每类推送必须有快照接口：messages / block-timelines / chats/{id} / versions。

## 计量与发布
- ledger 只追加、整数 quota；扣减与消息落库同事务；余额物化维护；每日免费额度重置任务幂等。
- 发布 saga 阶段落 `version_stages`（db_snapshot/build/asset_binding/security_scan/version_create_notify/quota）；阶段失败可重试且不产生半成品版本对外可见。
- 文件快照内容地址：`.storage/{idx}/{hash8}/{name}`；view/download 校验 chat 归属与路径穿越。

## 沙箱
- SandboxDriver 接口：`ensure/wake/sleep/exec/readFile/writeFile/screenshot/destroy`；docker 与 local-process 双实现；沙箱初始化注入 Vite base=/preview/{chat_id}/，发布构建 base=/pub/{chat_id}/{v}/（ADR-0007）。沙箱容器与 /pub router 挂 Traefik `webpreview`(:8081) 入口实现异源隔离（ADR-0012）；:80 对 /preview /pub 301 跳转；ensure 迁移旧入口标签（卷保留）。
- 容器：no-new-privileges、资源限额、持久卷独立、egress 白名单；local-process 仅限开发环境且启动时显式告警。
- sleep/wake：空闲阈值 stop；preview 代理遇 stopped 先 wake 再转发；wake 失败返回可重试错误而非挂死。

## 管理面与监控（ADR-0004/0005）
- `/api/v1/admin/*` 中间件链：Bearer → platform_role=admin → 落 admin_audit → handler；注册接口只产生 regular + 默认 workspace；admin 仅 `scripts/seed-admin` 创建。
- 模型配置版本化：写库 bump version + Redis `config:change` → worker 重载路由表；worker 禁止每请求读配置库。
- 核心表 RLS：业务事务 `SET LOCAL app.current_workspace`；BYPASSRLS 专用角色仅 admin 命名空间可用；repository 无裸查全表入口。
- 限流与配额：Redis 令牌桶 per-user/per-workspace；plan 活跃 round 并发上限；沙箱 cpu/mem/pids/egress 配额；默认值见 plan §12，改动需 ADR。
- 每服务 `/healthz` `/readyz` `/metrics`(prom-client)；metrics/readyz 仅 internal 网络；metrics label 禁高基数（chat_id/user_id 只进日志）。
- admin 监控 series 由服务端代理 PromQL；Prometheus/Grafana 不暴露公网。

## 安全与日志
- LLM 输出视为不可信输入：工具参数 zod 校验、路径白名单、命令注入防护（exec 用 argv 数组，不拼 shell 字符串）。
- 结构化日志带 chat_id/round_id/user_id/workspace_id；secrets/token/邮箱禁入日志与响应。