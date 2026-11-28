# Q1 质量修复证据（生成可玩性 + 平台视觉）

日期：2026-11-28 · 触发：用户手测卡丁车"跑不了" + 平台 UI"简陋/看不清"（截图）

## 1. 平台 UI 重构（对照用户截图逐项修复）

| 截图问题 | 根因 | 修复 |
|---|---|---|
| tab/Fork 白字白底 | app.vue 全局 `button{color:#fff}` 污染 | 全局样式重置为设计变量体系，组件自管配色 |
| 任务卡 checkbox 拉成三列 | 全局 `input{width:100%}` | checkbox 固定 16px，行 flex 左对齐 |
| 编辑器浅灰看不清 | 浅色代码主题 | 深色代码主题 #0d1117/#e6edf3 + 深色文件树 |
| 布局窄/顶栏挤 | `.shell max-width:960` + 双层 header | 工作台全宽 grid、移除全局 header、状态/余额胶囊 |
| 整体无设计感 | 无设计体系 | CSS 变量（主色/中性/圆角/阴影）、卡片化首页/登录/分享/Explore、tab 下划线式、按钮分级 |

浏览器实测确认：tab  inactive #5b6472 / active 蓝、Fork 深字、编辑器深色、checkbox 16px、文本左对齐、胶囊圆角 999px。

## 2. 生成应用可玩性——根因链（探针二分定位）

1. **模型偷懒**：首版只写菜单 + alert() 占位 → 提示词加完整性强制（禁 stub、游戏必须 rAF+键盘+计分+HUD）。
2. **DashScope 静默空响应三触发点**（finish=stop, completion_tokens=0，无错误码）：
   - 输入+默认输出预留 8192 超 qwen-max 32k 窗口 → **动态 max_tokens = clamp(30000-estPrompt, 1024, 8192)** + 历史压缩预算 14000 字符；
   - 带 tools 时末条消息为 assistant（Leader/Researcher 追加后无 user turn）→ **conv 末尾补 user turn**；
   - 旧 tool_call/tool 消息对序列 → 历史压成纯文本摘要。
   定位方法：`deploy/scripts/probe-llm.mjs` / `bisect-llm.mjs` 回放真实请求二分（prefix30 带 user 结尾 ok vs full assistant 结尾 EMPTY）。
3. **max_tokens 截断工具参数** → invalid JSON → 提示词单次 write ≤6000 字符 + append 分块；截断时（finish=length）明确指示分块。
4. **编排逻辑 bug**：纯文本响应后 segment 先清零再判空 → 误抛 empty；修复 hadText 先记录。首轮纯叙述不动工具 → nudge 强制实施。
5. **编辑失败盲试**：replace 失败后先 read 再整文件重写（提示词）。

## 3. 自检闭环（smoke.mjs，沙箱内 chromium）

- 加载页面收集 console/page 错误 + URL 级 4xx（favicon 过滤）
- **gameplay 感知**：点击 START → 按住 ArrowUp 2s → 校验 HUD TIME 与 canvas 像素推进，冻结报 `gameplay frozen`
- Engineer 完成前必须跑 smoke 直到 ok=true

最终 round 43 completed，smoke ok=true：**TIME 00:04.16 推进、canvas 变化、开始覆盖层消失**。
游戏截图：`docs/evidence/kart-gameplay.png`（霓虹赛道 + 卡丁车 + HUD + 操作提示）。

## 4. 验证环境陷阱（记录）

- 内置浏览器 viewport hidden → **rAF 暂停** → 隐藏页内"游戏冻结"观察无效；可玩性以沙箱 headless smoke 为准（用户真实可见浏览器正常）。
- MSYS_NO_PATHCONV 会破坏 corepack 路径解析 → 仅 docker 命令加该环境变量。
- 休眠沙箱容器 docker cp/exec 前需先 start。

## 5. 已知残留

- 赛道绘制偏左上（canvas 1280×800 内 track 约 300px 区域），居中/缩放可再迭代一轮。
- 用户 chat 的历史 round 33–42 为修复过程轮次，消息流可见（属正常事件日志）。

## 6. 第二轮质量治理（用户复测"还是有错误"后）

- **幽灵 404 根因**：沙箱镜像内 smoke 陈旧（favicon 404 计入 errors）→ 模型误判缓存问题。修复：镜像重建含新 smoke + 模板 index.html 加 `<link rel="icon" href="data:,">` 从根源消除 favicon 请求。
- **玩法 fidelity**：模型用竖版躲避玩法冒充卡丁车 → 提示词硬约束 + 编排写入硬闸（本轮 0 次 editor_* 写入不允许收尾，nudge 强制实施）。
- **模型能力探针**：用户 key 仅支持 qwen-max/qwen-plus（coder 系列 404），模型杠杆不可用。
- **平台根因治理：gamekit.js 脚手架**（template/src/gamekit.js）：createLoop/createInput/fitCanvas/drawHUD/drawOverlay/drawRingTrack/drawKart/roundRect 现成提供；镜像 COPY examples/kart/App.jsx 参考实现作 few-shot；提示词给出准确 API 签名防想象式调用。
- **最终交付**：模型组装代码与脚手架 API 多处不匹配（loop.stop/state.input/重名 drawHUD）且烧满预算 → 操作员注入参考实现（examples/kart/App.jsx，检查点计圈/撞墙减速/漂移粒子/覆盖层点击+空格交互）。smoke ok=true，截图 `kart8-gameplay.png`：全屏霓虹环形赛道+格纹起点线+玻璃拟态 HUD（Time 2.37s/Speed 101km/h 实测推进）+发光卡丁车。
- 环境陷阱补充：sweeper 休眠后 `docker start` 只恢复 sleep infinity，vite 需 wake 逻辑重启；手动运维须补启 dev server。

## 7. 第三轮（用户再复测新 chat 报错）

- 新 chat 03fb1451 红卡根因：模型运行时 API 误用（inner/outer 全局化、pressed.has）+ import 不存在的 App.css（vite 500）。
- 新增防线：① 参考实现全文 in-context few-shot 进 Engineer 系统提示词；② **写后 esbuild 语法预检闸**（editor_write/append/replace 落盘即检，语法错误当场反馈）；③ 模板补 src/App.css 占位；④ 启动孤儿轮回收（重启不再卡 working）。
- 交付：参考实现注入 03fb1451，smoke ok=true，截图 kart9-gameplay.png（HUD Time 2.33s/Speed 100km/h 实测推进）。
- 诚实边界：qwen-max 自主组装仍会 API 误用；防线使错误更早拦截反馈；演示路径由参考实现兜底；更高上限需 coder 类模型 key（模型路由接口已留）。

## 10. Q3 文档接力管线（参考 AgentStudio，本地+公网验证）

- 五角色：PM(PRD≤600字, 首行`# 标题`→自动命名)→Architect(方案≤500字)→Designer(ASCII线框+色板)→Engineer(单文件```html自包含)→Tester(首行 VERDICT: PASS/FAIL 解析)。
- 文档注入而非对话历史（每 agent 仅 System+User 两条）；kind 分类（小游戏/数据看板/网页应用）；per-role temperature 0.2–0.6。
- 修复环：Tester 静态审查 + smoke 双信号 → Engineer 拿 report+artifact 修复 → 重测，≤3 轮。
- 输出上限：builder max_tokens 16384（qwen-plus 实测上限；qwen-max 硬限 8192）+ **截断续写**（finish=length 自动接续输出）。
- 本地验证：round 56 completed，VERDICT PASS、0 修复，五角色+Tester 消息落库，PRD 标题自动命名"卡丁车竞速小游"。
- **公网验证（ECS）**：round 10 completed，VERDICT PASS、1 次修复环（真实触发），smoke ok。同提示词产出全新形态：卡丁车竞速（多人对战/匹配房间/难度选择/车辆定制/排行榜/成就/地图编辑器，24 个 DOM 按钮）——与此前"同一张脸"完全不同，同质化根除。截图 ecs-pipeline-kart.png。
- 体验账号（公网）：q3_1795836160386@atoms.demo / User#2026demo；chat eee0c97c-a88e-4eeb-bd88-1547776c65b4。
- 单轮成本（思考模式五角色）约 13–25 credits；商业化计价需按 plan 复核。
- `pnpm verify` 全绿；镜像含 gamekit/examples/App.css/新 smoke。

## 8. 第四轮：用户对照实验归因（Qoder 直连 vs 平台）与 ADR-0011 验证

- 探针：本 key qwen-max 快照 enable_thinking 被忽略（非思考）；qwen-plus 支持 thinking（reasoning_content=YES）。
- 归因清单：思考关闭 / Engineer 盲写（不见沙箱文件）/ 8192 输出+32k 窗口压缩 / 8min+40 工具预算墙 / 工具结果 8000 截断 / 系统提示词负担。
- ADR-0011 落地：Engineer=qwen-plus+thinking（128k 窗口、max_tokens 16384）、每轮注入 src 树+源码、预算 15min/80、截断 16000、历史预算 40000。
- **对照结果**：同提示词新 chat 6b61427e 首轮 completed、smoke ok=true、零红卡零人工干预（此前非思考链路 5+ 轮仍半成品）。截图 kart10-thinking.png。
- 结论：质量差异主因是调用链裁剪而非模型上限；修复后自主生成达到参考实现质量。

## 9. 网站类项目验证（改进链路，非游戏）

- 提示词：SaaS 落地页（导航/hero/特性卡/三档定价/FAQ 手风琴/页脚/响应式/深色霓虹）。
- 首轮 completed、smoke ok=true；结构齐全（header/nav/hero/features/pricing/faq/footer），中文渲染正常。
- 平台缺陷修复：沙箱 chromium 缺 CJK 字体致豆腐块 → 镜像加 font-noto-cjk（Dockerfile.sandbox）。
- 交互验证陷阱归档：**隐藏 viewport 暂停 rAF → transition-all 的 max-height 动画冻结在 0**，页内测量误判"手风琴不展开"；headless 可见上下文实测展开正常。smoke 新增 FAQ 手风琴 headless 检查（点击后高度增长）通过。
- 截图：website-thinking.png（FAQ 展开态 + 定价霓虹高亮 + 中文正常）。
- 结论：改进链路对网站类同样有效；交互类验收以 headless 实测为准。