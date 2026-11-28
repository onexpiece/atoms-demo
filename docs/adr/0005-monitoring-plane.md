# ADR-0005 · 监控面：健康注册表 + Prometheus 指标 + 管理页内置看板

- 状态：accepted
- 日期：2026-11-27
- 触发：用户新增需求（监控系统，统计各微服务状态）

## 背景
需要"统计各微服务状态"的监控系统。候选：
1. 仅 admin 页轮询各服务 /healthz（无时序、无容器级指标）；
2. **prom-client 指标 + Prometheus（internal）+ cAdvisor/node-exporter + admin 内置看板（server 代理 PromQL）**，Grafana 可选 profile；
3. 全量 Grafana 对外暴露 + 匿名访问（指标公网泄露、鉴权弱）。

## 决策
采用方案 2：
- 每个服务（web/server/worker）暴露 `/healthz`（存活）、`/readyz`（依赖就绪：PG/Redis/MinIO/docker）、`/metrics`（prom-client：http 请求耗时直方图、错误率、socket 连接数、round 活跃数、工具调用耗时、ledger 写入速率）。`/metrics` 与 `/readyz` 仅 internal 网络可达。
- compose `monitoring` profile：prometheus（scrape 15s、保留 3d/内存限额 300M（4C8G 档，ADR-0007）；16G 档可 7d）、cadvisor（容器级 cpu/mem/网络，含动态沙箱容器，限额 150M）、node-exporter（宿主）；grafana 为可选子 profile（独立登录，仅运维深度排查）。
- 服务状态表数据源：compose labels 声明的服务清单 + 各服务 readyz 探活 + 容器 inspect（重启次数/启动时间/镜像 tag）+ BullMQ 队列深度 + 沙箱池按 status 计数 + PG `pg_stat_activity` 摘要。
- admin 监控页：服务状态表（up/down、uptime、version、cpu/mem、restarts）+ 时序图（p95、错误率、队列深度、活跃 round、socket 连接、沙箱数）+ 沙箱池明细；时序由 server `/api/v1/admin/monitoring/series` **服务端代理 PromQL** 返回，Prometheus 不对外。
- 告警首期从简：admin 页红态 + 队列积压/服务 down 阈值 banner；webhook 告警留 P6。

## 理由
- "各微服务状态"必须含容器级与队列级，纯 healthz 轮询看不到沙箱池与积压；Prometheus+cAdvisor 是单机成本最低的标准解。
- PromQL 由 server 代理 + admin 守卫，避免把 Prometheus/Grafana 暴露公网（HTTP 明文环境下尤其重要）。
- 内置看板保证"验收打开 admin 就能看到监控"，不依赖 Grafana 配置手工步骤。

## 后果
- ECS 内存预算 +约 500MB（prometheus/cadvisor/node-exporter）；4C8G 档需把沙箱并发压到 2、构建并发 1（见 ADR-0006 容量表）。
- 指标命名与 label 规范进 rules/backend.md；禁止高基数 label（chat_id/user_id 不进 metrics label，只进日志）。
- 服务 down 的判定窗口 10s（scrape 15s + 探活 5s 取并集），演示 kill worker 后状态表变红时限 ≤15s。