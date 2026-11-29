# Atoms Demo · 多智能体驱动的应用生成平台

对 [atoms.dev](https://atoms.dev/) 的可运行复刻：输入一句想法，多个 AI 角色接力把想法变成**可玩/可用的网页应用**，全程可视化——角色输出折叠展示、代码实时上编辑器、应用在沙箱预览中直接运行，可发布公网链接、分享、Fork 继续迭代。

- **在线体验（无需注册）**：演示链接（含访问码）随交付单独分发、不写入公开仓库；打开后登录页出现"演示账号一键进入"（每日自动重置 100 credits，可完整跑 3~5 轮生成）
- 源码：本仓库（monorepo，`pnpm verify` 全绿：5 包 typecheck + 48 测试 + lint）

## 30 秒看懂主流程

1. 首页输入想法（如"做一个可玩的贪食蛇游戏"）→ 开始构建
2. 工作台左侧对话流：PM 出 PRD → 架构师出技术方案 → 设计师出交互原型 → 工程师写代码（右侧编辑器实时上屏）→ 测试工程师 headless 实测 + 静态审查，首行 `VERDICT: PASS/FAIL`
3. FAIL 则自动进入修复环（≤3 轮，把实测失败现象注入修复指令）；产物写入沙箱
4. 右侧预览直接玩；顶栏**发布**生成 `:8081/pub/{chat}/v1/` 公网链接 + 版本截图；版本卡可**恢复**该版本到编辑态；**分享**出免登录只读页；**Fork** 复制项目继续迭代

## 延展能力（主流程之外）

- **发布 Saga**：六阶段状态机 + MinIO 不可变产物托管 + chromium 自动封面截图 + 失败重试 + 源码快照（编辑态版本恢复）
- **预览异源隔离**（ADR-0012）：预览/发布产物走独立 :8081 入口，与主站不同源——生成代码无法读取主站会话凭据；旧 :80 链接 301 保留可达
- **多租户与协作**：workspace/RBAC（owner/editor/viewer）、邀请链接、成员 presence、分享只读页、Explore 广场、remix
- **计费与额度**：积分钱包（注册赠 100 credits/日重置）、整数 ledger 与扣费同事务、余额耗尽限流、管理台赠额
- **平台运维面**：管理台（用户/项目/沙箱/额度）、Prometheus 指标 + PromQL 白名单代理、沙箱空闲休眠/唤醒
- **韧性**：服务重启孤儿 round 自愈、ECS 重启 1 分钟全栈自愈（已演练）

## 技术栈与架构

```
apps/web      Nuxt3 + Pinia（工作台：流式消息/折叠卡/编辑器实时上屏/贴底跟随/预览最大化）
apps/server   Fastify + BullMQ（文档接力管线、发布 saga、envelope 鉴权、RLS 多租户、socket.io）
packages/protocol  zod 契约（envelope/角色/计费/run 预算/timeline 合并规则）——前后端同源
packages/sandbox-driver  DooD 沙箱驱动（Docker 容器内 vite dev + headless smoke 自检）
deploy/       compose 十容器栈：traefik/postgres/redis/minio/server/web/admin/prometheus
```

- **Agent 管线**：PM→架构→设计→工程→测试五角色**文档接力**（每角色只拿 System+User，上游产物以文档注入，不带对话历史——token 可控、角色职责单一）；产物为 **React 单组件 `src/App.jsx`**（沙箱模板 main.jsx 挂载、vite HMR 热更、Tailwind 可用；完整性由括号配平+export default 双校验把关）
- **模型组合**：文档角色 qwen-max；工程/测试 qwen3.8-flash + thinking（`thinking_budget` 封顶——实测 flash 思考不受 max_tokens 约束、单独计费，不封顶会烧穿预算）+ 16K 输出顶格 + 截断自动续写
- **质量闸门**：headless 浏览器实测（真实点击"开始"按钮、按键、canvas 像素 diff、HUD diff、控制台/网络错误）+ Tester 静态审查双信号，PASS 才放行

## 实现思路与关键取舍

| 取舍 | 决策 | 理由 |
|---|---|---|
| Agent 上下文 | 文档接力，不带对话历史 | token 可控、可复现；对话历史会让角色输出漂移 |
| 产物形态 | React 单组件（src/App.jsx），沙箱即 Vite+React+Tailwind | 早期为自包含单文件 HTML——6-8h 预算内确定性最高的形态（消灭构建/依赖失败类缺陷）；"能否支持 React"评估后演进：白拿 HMR/组件化，smoke 捕获 vite error overlay 兜住新增编译错失败面，实测同 prompt **首轮 VERDICT PASS / 0 修复 / 1.8 credits** |
| 质量闭环 | VERDICT 契约 + headless 实测双闸门 | 静态审查会误判（曾把标准 rAF 时间累积判为死循环），实测会漏报（按钮菜单游戏），双信号互补 |
| 工程师模型 | qwen3.8-flash+思考而非 qwen-max | 老 `qwen-max` 别名无思考/8K 输出；flash 思考+131K 输出，但必须 `thinking_budget` 封顶，否则单次生成烧穿预算 |
| 预算 | round 级输出 token/墙钟双上限 + 修复环内强制 | 修复环天然烧 token，不设闸门会无限跑 |
| 沙箱 | DooD 兄弟容器 + 空闲休眠 | 隔离 + 4C8G 单机资源可控 |

> 关键决策均有 ADR 存档（`docs/adr/0001-0011`），验证均有证据文档（`docs/evidence/`）。

## 当前完成程度

**已做**：上表全部 + 注册/登录/免注册演示入口、对账回路（断线重连不丢消息）、工作台全套交互、ECS 公网部署与韧性演练。

**没做（如实）**：
- 真实支付（Stripe）与 HTTPS/自定义域名——demo 用演示升级按钮 + HTTP 公网 IP
- 生成应用的"同产物迭代修改"——当前每条新消息是全新一轮生成（计划中，见下）
- deep research / 视频模式（atoms 的延展形态）

## 如果继续投入：优先级判断

1. **同产物迭代**（最高）：把上一版 App.jsx + 实测报告注入下一轮工程师生成，替代"从头重写"——收敛速度和成本都会显著改善；进一步演进为完整 React 工程（多文件 + 按文件修复），编辑器文件树与发布构建链路均已就绪
2. **失败信号直注修复指令**：smoke 的具体失败（哪个按钮、什么现象）直接结构化注入（管线已预留注入口）
3. 模型分层热切换：免费档 flash / 付费档 qwen4-max（同 key 实测可用，改一行配置）
4. 生产化：HTTPS+域名、Stripe、 coder 模型接入

## 本地运行

```bash
cp .env.example .env          # 填 LLM_API_KEY（百炼 DashScope）等
corepack pnpm install
docker compose --env-file .env -f deploy/compose.yml up -d --build
# 沙箱镜像需先构建：docker build -f deploy/Dockerfile.sandbox -t atoms-sandbox:latest .
```

## 工程文档

- 决策记录：`docs/adr/`（模型策略/部署形态/范围裁剪等 11 篇）
- 实施计划与进度：`docs/plan/implementation-plan.md`
- 验证证据：`docs/evidence/`（P0–P5 验收、ECS 公网部署、质量迭代 Q1–Q8 全程）

---
开发时间：2026-11-27 晚 — 2026-11-28（一个专注时段完成本 demo 的构建与部署）
