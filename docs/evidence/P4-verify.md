# P4 集成验证证据（本机 L1 · 演示路径 4 · 多 Agent 团队 + 深度研究 + 任务卡）

日期：2026-11-28 · 环境：同 P0–P3
判据：plan P4 验收 · 宪法第十条。

## 1. 协议级断言（node deploy/scripts/p4-assert.mjs http://localhost）

**9/9 PASS**（full + deep_research 真实四角色流水线）：

```
PASS  full+DR 创建成功
PASS  多角色接力 Leader→Researcher→Engineer→Analyst
PASS  Leader 产出任务卡  tasks=4
PASS  Researcher 报告先于 Engineer
PASS  Analyst 建议 chips  suggestions=3
PASS  Notebook 报告 block  Notebook,Editor,Editor,Editor
PASS  任务勾选回写  code=0
PASS  勾选后续轮正常完成  5 -> 10 条消息
PASS  @Researcher 仅路由单角色
```

## 2. 浏览器 UI 实测（browser-use）

- 首页模式开关：单 Agent(lite) / 多 Agent 团队(full) / 深度研究先行 checkbox 渲染并可操作；full+DR 创建→工作台
- 角色归属：🧭 Leader / 🔬 Researcher（"调研报告"徽章）/ 🛠️ Engineer / 📊 Analyst 头像+颜色标签
- **任务卡**：4 行 checkbox，勾选 false→true（PATCH /messages/:id/tasks 回写成功）
- **建议 chips**：3 条 Analyst 建议，点击填入输入框 ✓
- **@提及菜单**：输入 @ 弹出 6 角色选择 ✓
- 租户隔离副作用验证：非属主用户访问他人 chat → 消息不可见（RLS 生效）✓

## 3. 实现要点

- SOP 流水线：full = Leader(计划+tasks JSON) → [DR: Researcher(Markdown 报告 + Notebook block)] → Engineer(工具循环，提示词注入任务清单状态) → Analyst(评审+suggestions JSON)；lite = Engineer；@Role 提及 = 单角色
- 结构化输出解析：```tasks / ```suggestions 代码块 + 回退正则；解析失败降级为纯文本（不阻断）
- 任务勾选回写：PATCH 更新 metadata + revision + msg:update（携带 content/action_datas/type）+ chat:update；后续 run 的 Engineer 系统提示词含 `[x]/[ ]` 任务状态
- 消息角色归属：messages.role 存角色名；LLM 历史以【角色】前缀标注非 Engineer 发言
- race mode（N 路并行择优）按 plan 后置，未实现

## 4. 本轮发现并修复的缺陷

| # | 缺陷 | 修复 |
|---|---|---|
| 1 | 任务卡不渲染：msg:update 不携带 type，客户端 type 停留 'message' | payload 增 type 可选字段 + orchestrator/store 传递；渲染条件改 metadata 驱动 |
| 2 | 任务 PATCH 推送 content:[] 会清空客户端计划文本 | 推送携带真实 content/action_datas |
| 3 | parseMention 正则组 noUncheckedIndexedAccess | 显式守卫 |

## 5. 未验证项（显式声明）

- PM/Architect 角色仅注册表预留（SOP 未启用），@提及可路由但提示词为占位级。
- race mode 后置（plan 允许）。
- 任务卡"编辑文案"前端未暴露入口（API 支持 text 修改）。
- 多角色流水线的 budget 共享上限在长任务下的截断行为未专项压测。