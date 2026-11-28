# AGENTS.md · 协作入口

本仓库是"参照 atoms.dev 复刻 AI 多智能体建站平台"的求职挑战项目。任何 agent 会话开工前按顺序读：

1. [CONSTITUTION.md](CONSTITUTION.md) — 不可违背原则（冲突时最高优先）。
2. 本文件索引的 rules（按改动面选择）。
3. [docs/plan/implementation-plan.md](docs/plan/implementation-plan.md) — 当前 Tier/分期与验收项；§9 拍板清单未回复前**不要写业务代码**。
4. [docs/research/atoms-dev-research.md](docs/research/atoms-dev-research.md) — 对标行为证据（`[实测]`/`[推断]` 标注）。

## Rules 索引
| 文件 | 管辖 |
|---|---|
| [rules/engineering.md](rules/engineering.md) | 目录/命名/依赖/变更控制/提交/文档同步 |
| [rules/frontend.md](rules/frontend.md) | Nuxt3+Pinia、流式渲染、对账回路、工作台交互 |
| [rules/backend.md](rules/backend.md) | envelope/鉴权/租户/RBAC、事件日志、socket、计量、saga、沙箱 |
| [rules/verification.md](rules/verification.md) | 本机限制、浏览器实测、ECS 首验、演示路径 |

## 工作流
1. 确认当前分期与验收项 → 用任务列表拆步（3 步以上必建任务）。
2. 契约先行：改行为先改 `packages/protocol`，再前后端实现。
3. 实现 → `pnpm verify` → 浏览器/ECS 实测（按 rules/verification.md）。
4. 收尾：更新 plan 进度勾选；偏离调研写 ADR；汇报给结论+证据+未验证项。
5. 超范围需求：先 ADR 征求用户同意，不得顺手实现。

## 环境备忘
- Windows 本机无 Docker；容器首验在用户自备 ECS；LLM 默认百炼 DashScope（用户自有 key）。
- 内置浏览器驱动 UI 用 evaluate_script（viewport 常不可用）；停 dev 服务按精确 PID 清 node 孤儿进程。
- 与用户沟通用中文。

## 文档地图
- 调研：docs/research/atoms-dev-research.md
- 方案与分期：docs/plan/implementation-plan.md
- 决策记录：docs/adr/（D1–D6 拍板后创建）
- 部署与首验：deploy/（P0 创建）
- 演示证据：docs/evidence/（分期收尾创建）