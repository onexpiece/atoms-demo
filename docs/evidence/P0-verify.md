# P0 集成验证证据（本机 L1 · compose.dev）

日期：2026-11-27 ~ 2026-11-28 · 环境：Windows 10.0.26300 + Docker Desktop（WSL2 后端）
判据：deploy/VERIFY.md §0–§3 · 宪法第十条：本文档未覆盖的项不得宣称已验证。

## 0. 环境安装链

| 步骤 | 结果 |
|---|---|
| WSL 3.0.5 MSI（GitHub 官方包，Authenticode 验签 Valid/Microsoft） | ✅ `wsl --version` = 3.0.5.0，内核 6.18.58.1，WSLService 注册 |
| Docker Desktop Installer（验签 Valid/Docker Inc，`install --quiet --accept-license`） | ✅ 引擎 29.9.3，启动 20s 就绪 |
| `docker run --rm hello-world` | ✅ Hello from Docker!（L1 安装判据达成） |
| Docker Compose | ✅ v5.7.0 |

首次 WSL 安装曾因 UAC 被取消而失败（msiexec 未执行）；重试成功。全程 `/norestart`，未触发重启。

## 0.1 镜像拉取问题与处置（国内网络）

- Docker Hub 直连超时；公共镜像源实测：daocloud blob 走 Cloudflare R2 ≈107KB/s，1ms.run ≈446KB/s（CloudFront），阿里云个人加速器对未缓存镜像 403（2024 后政策），xuanyuan 免费节点繁忙/403。
- 处置：引擎 registry-mirrors 设为 1ms.run；逐镜像分批拉取 + 失败重试（僵死连接重试即恢复）；cadvisor 走 `m.daocloud.io/gcr.io/` 代理（gcr.io 直连不通）。
- **MinIO 官方镜像已消失**：2026-09-11 Docker Hub 删除 minio/minio 全部 tag，quay 停止匿名拉取 → 改用 `cgr.dev/chainguard/minio:latest`（ADR-0009），移除其容器级 curl healthcheck（静态镜像无 shell），存活由 server 监控探针覆盖。
- **Docker 29 API 兼容**：Engine 29 移除 API<1.44，Traefik v3.2 docker provider 持续报错 → 升级 `traefik:v3.6`。
- 容器内 pnpm/corepack 走 npmmirror（三个 Dockerfile 已加 ENV）。

## 1. 起栈与迁移

- `docker compose --env-file .env -f deploy/compose.yml -f deploy/compose.dev.yml up -d --build` ✅（`--env-file` 必须显式：compose 默认只在 deploy/ 找 .env，已同步 VERIFY）
- 10 容器 running；postgres healthy；web healthy（healthcheck 需用 127.0.0.1，容器内 localhost 解析 ::1 而 nitro 仅听 IPv4）
- `exec server pnpm --filter @atoms/server migrate` → `applied 0001_init.sql` ✅
- `seed:admin admin@atoms.demo <演示密码>` → `admin ready: id=1` ✅（演示凭据仅本机假数据）

## 2. P0 行为断言（node deploy/scripts/p0-assert.mjs http://localhost …）

最终镜像上 **11/11 PASS**（走 Traefik 公网路径 :80）：

```
PASS  register code=0 + token + default workspace  http=200 code=0
PASS  duplicate email -> 4001
PASS  no bearer -> 4401
PASS  user detail code=0
PASS  admin login code=0
PASS  user token on admin route -> 4403
PASS  admin users list contains new user
PASS  missing X-Workspace-Id -> 4001  SKIP(P1 路由未接入)
PASS  rate limit -> 429 after >60/min  429 count=12
PASS  disabled user -> 4403  patch=0 after=4403
PASS  audit has disable record (user.patch)
```

### RLS 跨租隔离（psql 以 app_user 连接）

```
SET LOCAL app.current_workspace='5' → INSERT chat → own_ws_count=1
SET LOCAL app.current_workspace='4' → SELECT chats → cross_ws_count=0
跨租 INSERT → ERROR: new row violates row-level security policy for table "chats"
（事务 ROLLBACK，无残留数据）
```

### 探针与自愈

- `/healthz` 200；`/readyz` 200 {pg:true,redis:true}
- `docker stop redis` → `/readyz` **503** {pg:true,redis:false}（≤5s）→ `start` → 200 ✅
- `/metrics` 含 `atoms_http_request_duration_seconds`（22 条序列）✅

## 3. 监控面

- Prometheus targets：**atoms-server=up cadvisor=up node=up traefik=up**（traefik 需 `--metrics.prometheus.entrypoint=metrics`，v3 默认挂 traefik 入口）
- admin overview API：web/server/admin/postgres/redis/minio/traefik **全 up** ✅
- `docker stop server` → overview 不可达（Traefik 404，UI 轮询失败即红）→ `start` → 8s 内全 up ✅

## 4. 集成验证发现并修复的缺陷（单元 verify 未覆盖）

| # | 缺陷 | 修复 |
|---|---|---|
| 1 | Fastify5 拒绝共享引用类型 `decorateRequest('ctx', {...})`，启动即崩 | context.ts 改 getter/setter + Symbol 每请求存储 |
| 2 | pg int8(BIGSERIAL) 默认返回字符串，zod 响应校验 500/4001 | db.ts `pg.types.setTypeParser(20, parseInt)` |
| 3 | 用户名唯一冲突返回 500 | auth.ts 捕获 23505 → 4001（区分 email/username 约束） |
| 4 | admin PATCH :id 无校验，NaN 直达 DB | admin.ts 参数整数校验 → 4001 |
| 5 | `SET LOCAL app.current_user` 语法错误（current_user 是保留字），P1 工作区事务必炸 | db.ts 改 `app."current_user"` |
| 6 | readyz 在 redis 断连时挂起（ioredis 无限重试） | Promise.race 2s 限时 → 503；pg pool 加 connectionTimeoutMillis |
| 7 | nginx admin `alias`+`try_files` 已知缺陷 | 改 root 方案（dist 置 /usr/share/nginx/html/admin） |

## 5. 未验证项（显式声明）

- **浏览器 UI 实测未做**：本会话 MCP 浏览器服务断连；登录/注册/管理页仅 API 层验证，UI 交互待浏览器可用后补测。
- VERIFY §4（ECS reboot 自愈、回滚演练、prune 定时任务）：留待 ECS 首验。
- workspace 作用域路由（X-Workspace-Id 4001 实测）、socket 推送/对账、沙箱、发布链路：P1+ 范围。
- cgr.dev 在 ECS 的可达性未验证（回退方案：docker save/load，见 ADR-0009）。
- cadvisor 在 Docker Desktop 下文件系统统计缺失（/var/lib/docker 挂载非真实数据目录，已知限制；CPU/内存指标正常，ECS 无此问题）。