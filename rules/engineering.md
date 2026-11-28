# Rules · 工程与变更控制

适用：全仓库。上位法：[CONSTITUTION.md](../CONSTITUTION.md)。

## 目录与命名
- monorepo：`apps/web`、`apps/server`、`packages/{protocol,ui,sandbox-driver}`、`deploy`、`scripts`、`docs/{research,plan,adr}`。
- 文件名 kebab-case；TS 符号 camelCase / 类型 PascalCase；DB 表与列 snake_case（对齐调研 §6.3）。
- 业务 identifier 命名对齐 atoms：`chat_id`、`round_id`、`attempt`、`block_type`、`version`、`file_key`。

## 依赖与抽象
- 新依赖必须先 ADR（理由 + 替代方案 + 退出成本）。优先标准库与已选栈内置能力。
- 禁止为"以后可能"写接口/适配器/feature flag；SandboxDriver 的双实现是宪法第六条要求的例外，仅限该处。
- 删除即删干净：不留 `_unused`、re-export 兼容、"removed" 注释。

## 变更控制
1. 开工前确认当前 Tier（docs/plan §9 拍板结果）与对应分期验收项。
2. 超范围想法 → `docs/adr/NNNN-*.md`（状态 proposed/accepted/rejected），用户同意后才实现。
3. 每个 PR/提交对应一个可验收行为；提交信息格式：`<type>(<scope>): <为什么>`，type ∈ feat/fix/refactor/test/docs/chore/deploy。
4. 提交前跑 `pnpm verify`（typecheck + lint + 契约测试 + 单测）；UI 行为另按 rules/verification.md 浏览器实测。

## 代码风格
- 默认不写注释；仅保留解释"为什么"的单行注释。
- 错误处理只在系统边界；内部信任类型与框架保证。
- 日志结构化（json），带 `chat_id/round_id/user_id/workspace_id`；禁止打印 token、secrets、用户邮箱。

## 文档同步
- 分期完成 → 更新 docs/plan 对应验收勾选与"当前进度"节。
- 行为偏离调研 → 更新调研文档标注或新增 ADR，二者必居其一。