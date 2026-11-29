# 部署首验清单（VERIFY）

> 适用：本机 L1（compose.dev）与单台 ECS（compose）。宪法第十条：未走完本清单不得宣称容器链路已验证。
> 环境：Ubuntu 22.04 / Windows+Docker Desktop(WSL2)；Docker Compose v2；4C8G 档配额见 ADR-0007。

## 0. 前置
- [ ] ECS：安全组开 80 + 8081（预览/发布异源入口，ADR-0012；22 限管理 IP）；固定 EIP；数据盘挂载且 Docker `data-root` 指向数据盘；8G 档已建 4G swapfile（swappiness=10）。
- [ ] `cp .env.example .env` 并填写：`POSTGRES_PASSWORD/APP_DB_PASSWORD/MIGRATOR_DB_PASSWORD/JWT_SECRET/MINIO_ACCESS_KEY/MINIO_SECRET_KEY/LLM_API_KEY/PUBLIC_BASE_URL=http://{EIP}`（本机填 http://localhost）。secrets 权限 600，不进仓库。
- [ ] `docker version` 与 `docker compose version` 通过（本机 L1 安装判据另含 hello-world）。

## 1. 起栈与迁移
- [ ] `docker compose --env-file .env -f deploy/compose.yml -f deploy/compose.dev.yml up -d --build`（ECS 去掉 dev profile；`--env-file` 必须显式指定，compose 默认只在 deploy/ 下找 .env）
- [ ] `docker compose ps` 全 healthy/running；`docker compose logs server` 无启动错误
- [ ] `docker compose exec server pnpm --filter @atoms/server migrate` → applied 0001_init.sql
- [ ] `docker compose exec server pnpm --filter @atoms/server seed:admin <email> <password>` → admin ready

## 2. P0 行为断言（curl / 浏览器）
- [ ] 注册：`POST /api/v1/auth/register` → code 0，返回 token + 默认 workspace；重复邮箱 → 4001
- [ ] 未带 Bearer 访问 `/api/v1/user/detail` → 4401；带 token → code 0
- [ ] 缺 `X-Workspace-Id` 访问 workspace 作用域接口 → 4001（P1 路由接入后复测）
- [ ] 普通用户 token 访问 `/api/v1/admin/users` → 4403；admin token → code 0 且能看到刚注册用户
- [ ] admin PATCH 禁用该用户 → 其业务请求 4403；`/admin/audit` 有对应记录
- [ ] RLS：以 app_user 连接 DB，`SET app.current_workspace='<其它ws>'` 后查 chats → 0 行（跨租拒绝）
- [ ] 限流：1 分钟内 >60 次请求 → 429
- [ ] 探针：`/healthz` 200；停 redis 后 `/readyz` 503，恢复后 200；`/metrics` 含 atoms_http_request_duration_seconds

## 3. 监控面
- [ ] admin 监控页：web/server/admin/postgres/redis/minio/traefik 状态表全 up
- [ ] `docker compose stop server` → ≤15s 状态表 server 变红；`start` 后回绿（自愈）
- [ ] Prometheus targets（internal）：server/cadvisor/node/traefik up

## 4. 韧性与回滚
- [ ] ECS `reboot` 后 `docker compose ps` 全自愈（restart 策略 + 卷）
- [ ] 回滚演练：镜像打 tag → 改 tag → `up -d` 回到旧版本 → 再回新
- [ ] 每日 `docker image prune -f` 定时任务已配置；每周自动快照已开启

## 5. 记录
- [ ] 每步命令与输出摘要存入 `docs/evidence/P0-verify.md`（不含 secrets）
- [ ] 未验证项显式列出（如 P1 才有的 block/预览断言）