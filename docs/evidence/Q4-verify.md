# Q4 验证 · 清扫器误杀在途 round + 截断产物防线（公网同 prompt 复验）

- 日期：2026-11-28
- 环境：ECS 8.133.250.15（公网）、Q3 管线 + 5/15 计价 + free 20 credits 部署
- 关联：ADR-0011 修订、Q3 证据（Q1-verify.md §10）

## 1. 缺陷一：清扫器误杀在途 round 的沙箱（公网实测发现）

同 prompt 公网验证（round 11，chat 2cefae94）与用户贪食蛇实测（round 12，chat 72c94580）双双 `failed/internal_error`：`docker exec` 撞 409（container not running）。

精确时间线（docker inspect）：

| round | 沙箱启动 | 沙箱被睡（exit 137） | 撞 409 的环节 |
|---|---|---|---|
| 11（卡丁车） | 03:43:17.9 | 03:54:08.6（= 启动+10min50s，清扫器 60s 一跳） | repair-2 writeArtifact（03:54:29） |
| 12（贪食蛇） | 03:50:34.4 | 04:01:08.6（= 启动+10min34s） | repair 后 writeArtifact/smoke |

根因：清扫器只认 `sandboxes.last_active_at`（仅预览 HTTP 流量刷新），流水线 exec 不刷新；Q3 Tester（thinking 模式）单轮 3~6min，修复循环超 10min 无预览流量即被睡。本地 6min 内跑完未复现。

## 2. 缺陷二：截断产物落盘（第二轮复验发现）

修复一后复验（round 13，chat 71e281b8）：**沙箱存活 20+min（Up 15min 时点旧代码必死）→ 修复一生效**；round 走满 3 次修复后被输出 token 预算（65536）干净停止（status=stopped/budget_exceeded，预算强制生效），verdict=FAIL、cost 1,577,610 quota（≈15.8 credits）。

但最终产物 `index.html`（75,500B）为**截断 HTML**：vite 解析 EOF-in-text → 预览 500。repair-3 输出顶满 max_tokens，续写一轮仍未闭合 `</html>`；extractHtml 只认 ``` 围栏不做结构校验，截断产物照样落盘并覆盖上一轮的完整版本。

## 3. 修复（`pnpm verify` 全绿，EXIT=0）

| 文件 | 改动 |
|---|---|
| packages/protocol/src/run.ts | ROUND_MAX_WALL_CLOCK_MS 15→25min（thinking Tester 单轮 3~6min，15min 撑不住 2 次修复） |
| apps/server/src/index.ts | 清扫 SQL 排除 `chat_id IN (SELECT ... FROM rounds WHERE status IN ('queued','running'))` |
| apps/server/src/pipeline.ts | writeArtifact/smoke 前刷新 last_active_at；修复循环每轮补 isStopped()（预算强制）；**isCompleteHtml 门槛**（未闭合 `</html>` 视为无效产物→针对性修复提示；循环外落盘只接受完整版本，保留上一轮完整产物） |

部署：tar 同步 → compose build server（层缓存 ~40s）→ up -d server，public=200。

## 4. 第三轮公网复验（截断防线部署后，同 prompt）

- 账号：q4b_*（新注册）；chat：49fce10c-3b60-484d-88f7-e97468f922a6（round 14）
- 结果：**status=completed**（20min 自然走满 3 修复，未触预算截停）、verdict=FAIL、repairs=3、cost 1,390,015 quota（≈13.9 credits）
- 产物：`</html>` 闭合完整（防线生效），vite 正常渲染（标题/14 按钮/菜单文案），**smoke 实测 gameplay frozen**（canvas 0×0、HUD 不推进）→ Tester FAIL 与地面真相一致。截图 docs/evidence/q4-kart-frozen.png。

三轮公网复验汇总：

| 轮 | round | 沙箱存活 | 结局 | 验证点 |
|---|---|---|---|---|
| 1（chat 2cefae94） | 11 | ✗ 10min50s 被睡 | failed/internal_error | 暴露缺陷一 |
| 2（chat 71e281b8） | 13 | ✓ 全程 20min+ | stopped/budget_exceeded（输出 token 顶格） | 修复一生效；预算强制生效；暴露缺陷二 |
| 3（chat 49fce10c） | 14 | ✓ 全程 20min | completed/FAIL×3 | 截断防线生效；管线闭环健康；生成质量本轮未收敛 |

基础设施结论：清扫器误杀、预算绕过、截断落盘三个缺陷全部修复并验证；round 全程不再被基础设施杀死。

质量结论：链路无裁剪（thinking/16k/128k 均生效）情况下，qwen-plus 首轮生成的游戏仍带 deferred-init/冻结类缺陷，3 次修复不总收敛（公网 4 轮中 1 轮 PASS：03:22 同 prompt 1 修复 PASS；本地 0 修复 PASS）。**Tester+smoke 质量闸门工作正常——不放过坏游戏。**

## 5. 观察项（未改动）

- worker 并发=2：两个 thinking 轮并行时 Tester 单轮拉长（3~6min），4C8G 下或有资源竞争；plan 记录“4C8G 档全局构建并发 1”与代码（2）不一致，留待复核。
- 3 修复满额轮 cost ≈15.8 credits（free 每日 20）：干净轮 ~6-9 credits 可跑 2-3 轮/日，满修复轮 1 轮/日——如实告知用户。
- Tester 静态审查存在过度严格/误判倾向（如把标准 rAF 时间累积判为“死循环”），但本轮 FAIL 均有真实缺陷或 smoke 证据支撑，方向正确。

## 6. 待办

- 生产化后置项不变（HTTPS/域名、Stripe、coder key，见 ADR-0010/0011）。
