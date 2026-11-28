# Q5 验证 · 模型组合（qwen-max + qwen3.8-flash）与计价 v2（公网）

- 日期：2026-11-28
- 环境：ECS 8.133.250.15、Q3 管线、ADR-0011 修订 2
- 用户拍板：builder（工程师+测试员）用 qwen3.8-flash+thinking，talk 角色用 qwen-max；计价 completion 15→10 quota/token，free 每日 20→15 credits（15 credits 须够 2 个简单项目）

## 1. 探针依据（同 key 实测）

- qwen3.8-flash：思考 ✓（reasoning_content + think tokens 计费）、max_tokens 区间 [1, 131072]（400 报错直读）、40k token 输入实测接受
- qwen-max（老别名，talk 用）：无思考、[1,8192]、短文档输出够用
- 角色映射合理性：qwen-max 无法坐工程师席位（输出 8k 撑不起 16k 长产物、32k 窗口塞不下产物审查）

## 2. 代码与配置落点

- config.ts：LLM_ENGINEER_MODEL 默认 qwen-plus → **qwen3.8-flash**
- orchestrator.ts：COMPLETION_TOKEN_QUOTA 15 → **10**（prompt 5 不变）
- auth.ts / billing.ts / p5 契约测试：free 每日 **15 credits**
- ECS .env：LLM_ENGINEER_MODEL=qwen3.8-flash + server 重建重启
- `pnpm verify` 全绿（EXIT=0）

## 3. 公网复验实录（两轮）

**第一轮（round 15，chat 76dc4e67）——暴露 flash 思考失控**：注册即验 WALLET_START=1,500,000（=15 credits 新额度生效）。qwen3.8-flash 单次代码生成思考 10 分钟、产出 47k 字符，续写后输出 token（思考不计入 max_tokens、单独计费）烧穿 65536 round 预算 → stopped/budget_exceeded、verdict null（测试员未上场）、cost 840,730。探针佐证：简单请求 flash 思考 5,225 tokens/46.4s。

**修复（thinking_budget）**：DashScope `thinking_budget` 整数参数实测有效（46.4s→7.3s，思考 5225→249）。落地 `LLM_ENGINEER_THINKING_BUDGET=4096`（config.ts / llm.ts / pipeline.ts builder 路径），`pnpm verify` 全绿，重新部署。

**第二轮（round 16，chat 90059f23，同 prompt 最终复验）**：
- 10 分钟走完 3 次修复（代码周期 10min→<2min），cost **961,690 quota（9.6 credits）**，钱包 1,500,000→538,310
- 结局 stopped/budget_exceeded（输出预算恰好在第 3 次修复后、最终测试前耗尽），verdict 记 FAIL×3
- **但最终产物实测：smoke ok=true（游戏可玩、无控制台错误、canvas 正常）**——修复 3 已把游戏修好，只是没来得及跑最终 verdict。截图 docs/evidence/q5-kart-playable.png（13.5KB 紧凑产物，25 按钮富功能）
- 演示账号：q5b_1795847583@atoms.demo / User#2026demo

## 4. 计价达标判定

- 简单项目（0-1 修复轮）：估算 4-5 credits → **15 credits 可跑 2-3 个简单项目，达标**（用户规格：2 个）
- 硬项目（满 3 修复 flash 轮）：实测 9.6 credits + 预算截停——留给用户的取舍项（调高 ROUND_MAX_OUTPUT_TOKENS 可让 verdict 跑完，但满修复轮成本超 15 credits）
## 5. Q6 放宽与新 key 发布（同日续）

- **放宽（用户拍板）**：ROUND_MAX_OUTPUT_TOKENS 65536→**131072**（覆盖满修复轮的最终 verdict）；免费额度 15→**100 credits/日**（pro/max 阶梯同步 300/1000）。`pnpm verify` 全绿后部署。
- **新 key 发布**：用户提供新 key（实测有效）→ 本地+ ECS .env 同步替换 → 容器 force-recreate，public=200，**注册即验 WALLET_START=10,000,000（100 credits 生效）**。
- **复验实录（round 17，chat de8faa44）**：新 key 前半轮完全正常（PM/架构/设计/工程/测试 1 五角色产物齐全、进入修复循环）→ 第 2 轮测试调用时 DashScope 返回 **Arrearage（账户欠费）**，round 以 llm_error 结束；**失败轮未扣费**（钱包仍 10,000,000）。旧 key 探测仍可用（另一账户）。
- **用户拍板：保持新 key 等充值**。充值后无需任何操作/重启，管线自动恢复（key 已就位）。
- **充值后恢复复验（round 18，chat ebda248b）**：key 实测 200 → 同 prompt 完整跑通——9 分钟 / 3 修复 / **cost 1,130,180（11.3 credits）** / 钱包 10,000,000→8,869,820 / **status=completed（放宽后的 131072 预算让最终 verdict 如期跑完，对比 round 16 被截停在 verdict 前）**。本轮 verdict FAIL×3：产物结构完整、canvas 700×500 正常、UI 丰富（"极速卡丁车"），但 smoke 实测 gameplay frozen——本轮 FAIL 判定准确（区别于 round 16 的误标案例）。充值后无需任何操作，自动恢复已验证。
- 欠费背景参考：当日按用户要求执行的能力上限探测消耗约 250 万输入 token（多为 max 系单价）+ 8 轮完整管线验证。

## 6. Q7 工作台呈现与 smoke 假阴性（用户公网实测驱动，同日）

用户实测（chat 784a699b，贪食蛇）：①对话刷出 19.9KB 代码而编辑器空；②显示"已就绪"但预览空白。诊断：round 19 实为 failed/internal_error（LLM 流中断，报错不含 'llm http' 被误分类），writeArtifact 未执行故编辑器/预览空，且失败无任何界面提示。

**修复一（呈现层）**：code 消息改紧凑卡（MessageItem：文件名+KB+指向编辑器）；编辑器实时上屏（BlockPanel 从消息流合成 live index.html，流式更新驱动，writeArtifact 前不再空白）；round 失败/预算截停落 **System 错误卡**（orchestrator pushSystemCard 落库+推送，不再"已就绪"无提示）；错误分类 `/^llm/` 统一归 llm_error（流中断不再误报 internal_error）。`pnpm verify` 全绿，server+web 已部署。

**修复二（smoke 假阴性——重大）**：原启动逻辑只取页面**第一个** button 判是否"开始"——贪食蛇产物首个按钮是设置齿轮 ⚙️、开始键排第二 → 从未启动 → "gameplay frozen" 假阴性 → Tester 以此为证据判 FAIL×4（round 20 烧 13.3 credits 修不存在的 bug）。修复：扫描全部按钮（textContent/id/title 匹配 `开始|start|play|进入|重新|重开`）点击，点击失败回退空格+canvas 路径；HUD 正则放宽（得分/分数/SCORE/时间/长度/LEVEL）。**热拷实测：round 20 贪食蛇 ok=true 可玩**（蛇移动、进入游戏结束画面、零控制台错误）——当日多轮 "frozen" FAIL 判定统计失真，实际可玩率显著高于 verdict 显示。截图 docs/evidence/q7-snake-playable.png。atoms-sandbox 镜像已重建（后续新沙箱生效）。

**Key 策略（用户拍板）**：恢复旧 key 为主（round 20 全程可用验证），新 key 留作备用（其账户已充值）。

## 7. Q7 续 · 预览空白与 block_timeline 持久化缺失（用户二轮实测驱动）

用户复测报告"预览全白 + 生成中对话框消失"。浏览器实测（browser-use 复现）定位：

- **block_timeline 持久化缺失（Q3 重构遗漏的硬 bug）**：writeArtifact 只写 tool_actions + 发 TIMELINE_START socket，**从未写 block_timeline 表**——而刷新/重连后编辑器与"是否有产物"判定都读该表（GET /chats/:id/block-timelines 实测返回空 data_list，尽管 tool_actions 有 5 行）。后果链：刷新后编辑器空（被 liveCode 合成掩盖了一半）→ hasArtifact 误判 false → 新加的预览守卫把**有产物**的 chat 误显示为"无产物"（用户所见"预览全白"）。修复：writeArtifact 增加 block_timeline UPSERT（(chat_id,index=0) 单行、全量 content、content_index 递增）；两个已完成 chat 的历史产物已回填（b33fc2ce/90059f23）。浏览器实测复验：iframe 恢复、vite connected、无 500。
- **"生成中对话框消失"未能在受控会话复现**（发消息触发 round，全程消息区/输入框健在、无 JS 报错）。最可能成因：用户页面停留在我连续重部署之间的旧版 JS，路由懒加载旧 hash chunk 404 → 整页崩溃。处置：硬刷新（Ctrl+F5）；部署侧已收敛（本轮起不再频繁重建 web）。
- 意外教训：部署重启会打断在途 round（孤儿恢复标 internal_error，无错误卡）——round 22 即因此失败（复现期间我自己触发）；部署前应确认无在途 round。
- **角色输出折叠（用户拍板"做成一个角色处理完后，折叠这个角色的输出"）**：prd/arch/design/test/report 类消息默认折叠为一行摘要条（首行预览+展开/收起），正在流式的消息保持展开，完成后自动收起；浏览器实测 13 条文档折叠后对话区高度 17,298px→1,992px（-89%），点击展开/收起正常。
- **贴底跟随 + 预览最大化/新窗口（用户反馈"要拖到最下面/预览无最大化"）**：消息区改为贴底跟随（新增消息与流式内容增长都自动滚底；用户上翻 >80px 时不打扰）；预览栏增加"最大化"（收起左栏全屏预览，可还原）与"新窗口"（target=_blank 直开 /preview/<chat>/）。浏览器实测三项均通过。
- **"仍要拉到最下面"——真根因是 flex/grid 约束链断裂（P1 遗留布局 bug）**：`.messages` 缺 `min-height: 0`、`.left`（grid 项）同样缺、grid 行未显式约束——流式内容增长把整个页面撑高，**输入框被顶出视口、页面级滚动**，自动跟随滚的是从未内滚的消息 div（等于没滚）。修复：`workbench` grid-template-rows minmax(0,1fr)+overflow:hidden、`.left`/`.messages`/terminal/versions 全链补 min-height:0。浏览器实测（855px 移动布局）：页面零滚动、输入框恒可见、消息区内滚+贴底（nearBottom 持续 true）；桌面单行布局由 CSS 确定性成立。附带修复：被中断 round 的空消息由永久"生成中…"改为"（无输出，本轮可能被中断）"。
