# ADR-0011 · 模型调用策略与预算调整（质量对标直连 IDE）

- 状态：已采纳（2026-11-28）
- 关联：ADR-0007（4C8G 档）、plan §12、Q1 证据 §6/§7

## 背景

用户对照实验：同提示词在 Qoder 直连（带思考的新版 max 快照）生成质量显著高于本平台。探针证实本 key 的 qwen-max 快照不支持 enable_thinking，qwen-plus 支持。原调用链存在多处质量裁剪：思考关闭、8192 输出上限+32k 窗口压缩、Engineer 盲写（不见沙箱当前文件）、历史/工具结果截断、8min/40 工具预算。

## 决策

1. Engineer 角色改用 `qwen-plus` + `enable_thinking=true`（128k 窗口），max_tokens 16384；talk 角色保持 qwen-max。配置项：LLM_ENGINEER_MODEL / LLM_ENGINEER_THINKING / LLM_ENGINEER_MAX_TOKENS。
2. Engineer 每轮开工前注入沙箱文件状态（src 树 + 现有源码 ≤12000 字符）为 user 消息，消除盲写。
3. 预算放宽：round 墙钟 8→15min、工具调用 40→80（覆盖 plan §12 默认值）。
4. 工具输出截断 8000→16000 字符；smoke 错误全文反馈。
5. 历史压缩预算对 Engineer 路径放宽（128k 窗口下 CHAR_BUDGET 40000）。

## 后果

- 单轮成本上升（thinking tokens 计费），免费额度消耗更快；演示环境可接受，生产化需按 plan 计价复核。
- qwen-plus 思考模式延迟更高（首 token 慢），流式体验略降；质量优先。
- 若后续 key 支持带思考的 max 快照，改 LLM_ENGINEER_MODEL 即可切换，接口不变。

## 修订（2026-11-28，Q4）

Q3 文档接力管线上 ECS 公网实测后两项修订：

1. **墙钟 15→25min（ROUND_MAX_WALL_CLOCK_MS）**：thinking 模式下单轮 Tester 审查 3~6min，含 2 次修复的 round 实测 11min+，15min 必然截断质量收敛路径；输出 token 上限 65536 不变（成本护栏）。
2. **预算强制补齐**：原 isStopped 只在 pm/arch/design 后检查，修复循环内不检查——长修复可绕过预算无限跑。修复循环每轮开头补检。
3. **清扫器与在途 round 互斥**（缺陷修复，见 docs/evidence/Q4-verify.md）：清扫器只认 `last_active_at`（仅预览 HTTP 流量刷新），流水线 exec 不刷新；round 内 Tester 审查期超过 10min 即沙箱被睡，后续 writeArtifact/smoke 撞 409 → round failed(internal_error)。修复：清扫 SQL 排除 queued/running round 的 chat；流水线 writeArtifact/smoke 前刷新 last_active_at。
4. **截断产物防线**：max_tokens 截断的代码可能闭合 ``` 围栏但 HTML 结构不完整（预览 500）；extractHtml 不校验。修复：未闭合 `</html>` 视为无效产物走修复路径，最终落盘只接受完整版本。

## 探针复核（2026-11-28，用户指出 Qoder 同 key 可用"qwen max 4"后实测）

同 key 实测（deploy 临时探针，400 报错区间直读 + 超大输入实测）推翻"接入档位差异"假设，差异实为**模型代际**：

| 模型 | 思考 | max_tokens | 输入窗口 |
|---|---|---|---|
| qwen4-max | ✓ | 参数至 100 万不拒（受窗口约束） | 983,616（400 报错读出，~1M 级） |
| qwen3.8-max / qwen3.7-max | ✓ | 131,072 | ≥300k（实测接受，未探顶） |
| qwen-plus（现用 engineer） | ✓ | 32,768 | ≥300k（远超配置的 128k） |
| qwen-max（老别名，talk 角色现用） | ✗ | 8,192 | 32k |

结论：本 key 完全支持带思考的新一代 max。切换 engineer 到 qwen4-max 只需改 `LLM_ENGINEER_MODEL`（热生效）；代价是 max 系单价显著高于 qwen-plus，免费额度轮次会明显减少。

## 修订 2（2026-11-28，用户拍板：模型组合与计价 v2）

探针矩阵基础上用户选定 **qwen-max + qwen3.8-flash 组合**：

1. **角色映射**：talk（PM/架构/设计师）= qwen-max（LLM_DEFAULT_MODEL，短文档输出，8k 上限够用）；builder（工程师+测试员）= **qwen3.8-flash + thinking**（探针实测：思考 ✓、max_tokens [1,131072]、40k 输入接受）。qwen-max 老别名不能坐工程师席位（无思考/8192 输出/32k 窗口，见探针矩阵）。
2. **计价 v2**：completion 15→**10** quota/token（prompt 5 不变）；free 每日 20→**15 credits**。设计目标"15 credits 跑 2 个简单项目"：简单轮（0 修复）估算 ~4 credits（34k prompt×5 + 23k completion×10），含 1 修复 ~7.2 credits，两个含 1 修复的简单项目 ≈14.4 ≤ 15 ✓。
3. 代码落点：config.ts LLM_ENGINEER_MODEL 默认改 qwen3.8-flash；orchestrator.ts COMPLETION_TOKEN_QUOTA=10；auth.ts DAILY_FREE_QUOTA=15×1e5；billing.ts free=15；p5 契约测试同步。ECS .env 同步 + 重启。

## 修订 3（2026-11-28，用户拍板：预算放宽 + 免费额度上调）

1. **ROUND_MAX_OUTPUT_TOKENS 65536→131072**：thinking 计费下满 3 修复轮实测需 ~105k，原上限恰在第 3 次修复后、最终 verdict 前耗尽——Q5 复验中可玩产物被误标 FAIL（smoke ok 但 verdict 没跑成）。
2. **免费（默认）额度 15→100 credits/日**（演示环境对评估者慷慨）；为保持套餐阶梯连贯 pro 50→300、max 200→1000。
3. 满修复轮成本估算：~105k 输出×10 + ~150k 输入×5 ≈ 18 credits，100 credits 日额度可承受 ~5 个满修复轮或 ~20 个简单轮。