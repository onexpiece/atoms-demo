# ADR-0004 · 管理面与业务面分离：独立应用 + 独立入口 + 平台级角色

- 状态：accepted
- 日期：2026-11-27
- 触发：用户新增需求（注册功能；业务/管理页面分离；管理另入口；用户管理与模型配置）

## 背景
需求要求管理页面（注册用户管理、模型配置等）与业务页面分离且有另外入口。候选：
1. 同应用隐藏路由 `/admin`（bundle 与鉴权混在一起，分离弱）；
2. **独立前端应用 `apps/admin` + 独立 Host 入口 + 平台级角色守卫**；
3. 独立后端服务 admin-service（微服务拆分之一）。

## 决策
采用方案 2，并在服务端以命名空间隔离：
- 入口：`http://{ecs_ip}/admin/`（独立应用 apps/admin，base=/admin/，Traefik PathPrefix；ADR-0007 取代原独立 Host 形态）；业务主站不含任何 admin 路由/代码/菜单。与业务同源 → storage key 命名空间隔离（`atoms.admin.*`）。
- 角色：`users.platform_role ∈ {user, admin}`，与 workspace 内 role（owner/admin/editor/viewer）**正交**；workspace 的 admin 不等于平台 admin。
- 注册接口公开但**只产生 regular 用户 + 默认 workspace**（对齐 atoms 的 `Atoms_XXXXXXXX` 自动用户名）；首个平台 admin 由 `scripts/seed-admin` 创建，不存在"注册成 admin"路径。
- 管理 API 统一 `/api/v1/admin/*`，中间件链：Bearer → platform_role=admin → 审计落 `admin_audit` → handler。业务 API 不信任任何 admin 暗示头。
- 异源入口带来免费隔离：admin 与业务的 localStorage/cookie 天然不共享；admin token 存 admin 源下独立 key。
- 管理功能首期：用户列表/搜索/详情/禁用/启用/套餐与额度调整；模型配置 CRUD（alias/provider/baseURL/upstream_model/enabled/credit 单价/路由权重）+ 版本化热生效；审计查询；监控页（见 ADR-0005）。
- 不拆独立 admin 后端服务：单体内命名空间 + 独立中间件链已满足隔离与审计，拆服务留到规模需要时（见 ADR-0006 扩展路径）。

## 理由
- 独立 bundle + 独立 Host 是最小成本的真分离：业务用户下载不到 admin 代码，入口可单独关/限 IP。
- 平台角色与租户角色正交，避免"workspace admin 越权看全平台用户"的经典漏洞。
- 审计表使"谁在何时改了什么模型配置/禁用了谁"可追溯，面试可演示。

## 后果
- 新增 apps/admin、model_configs、admin_audit、users.platform_role；错误码新增 4403（权限不足）。
- 模型配置热生效：config 版本号 + Redis pubsub `config:change` → worker 重载路由表；禁止 worker 每请求读库。
- 安全组仍只开 80；admin 入口可选加 IP 白名单（Traefik middleware），默认不开以免验收受阻。