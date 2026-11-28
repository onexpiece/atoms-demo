# ADR-0008 · 技术栈定稿 TS monorepo 与首期 Tier T3

- 状态：accepted
- 日期：2026-11-27
- 决策点：D1、D6（D2/D3/D5 按推荐默认生效）

## 决策
- **D1=A**：pnpm monorepo，全 TypeScript。
  - apps/web：Nuxt3 + Pinia（业务前端，SSR）
  - apps/admin：Vite + Vue3 SPA（base=/admin/，独立入口）
  - apps/server：Fastify + Socket.IO + BullMQ + PostgreSQL + Redis（API/网关/worker 同镜像不同 command）
  - packages/protocol：envelope/错误码/zod DTO/Socket 事件/工具命令名（单一事实源）
  - packages/sandbox-driver：docker-local | docker-remote | local-process 接口
- **D2=A**：ECS Docker 沙箱 + local-process 开发降级。
- **D3=A**：Socket.IO websocket-only + HTTP 对账回路，事件名对齐 atoms。
- **D5=A**：OpenAI-compatible 适配层，默认百炼 DashScope（qwen 目录），`default_model=auto` 路由表。
- **D6=T3**：首期交付 P0–P5（闭环+发布托管+管理面/监控/多租加固+多 Agent 团队/深度研究+商业化与协作）；P6 生态按需另议。

## 理由
单语言类型贯通使"契约单一事实源"（宪法第三条）可机械执行；Nuxt3 与目标站前端同构利于交互对标；T3 覆盖用户全部已提需求（注册/管理/监控/多租/多 Agent/商业化）。

## 后果
- 编排/地址/容量/本机模式分别受 ADR-0001/0007/0003 约束。
- P0 验收即含 RLS、限流、注册、探针；管理面与监控在 P3 全量但 P0 落角色/审计/探针地基。
- 模型目录与计费单价进 model_configs，禁止硬编码于代码。