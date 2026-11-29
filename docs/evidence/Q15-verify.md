# Q15 验证 · 测试反馈四缺陷修复（样式 / 需求保真 / 版本恢复 / 预览隔离）

日期：2026-11-29。驱动：用户测试反馈四条——样式未正确生效、优先级筛选被替换成排序、缺少编辑态版本恢复、预览可读取主站会话（隔离风险）。
环境：本机 L1 同构栈（Docker Desktop + Traefik），账号 fixtest@atoms.demo（ws=31），chat `ac358d74-54db-42db-8e69-67e0aef5a56b`。

## 1 样式未正确生效 —— 根因与修复
根因：Tailwind v4 全靠 `src/index.css` 首行 `@import "tailwindcss";`；code 角色被允许覆写 index.css 且无保留护栏，LLM 写自定义 CSS 时丢失 import → 全部 utilities 静默失效；`path=index.html` 还能覆盖模板入口。
修复（apps/server/src/pipeline.ts `guardFiles`）：落盘前强制 index.css 保留/前置 tailwind import；过滤 `index.html`（模板入口由 cp 提供）；code prompt 增护栏；smoke 增 preflight 探针（新建 div 的 box-sizing 应为 border-box）。
证据：
- 单测 `apps/server/test/unit.test.ts`「样式护栏 guardFiles」3 例通过（丢失自动前置 / 已含不重复 / 过滤 index.html）。
- 实测任务应用 `src/index.css` 首行 `@import "tailwindcss";`（LLM 写了 `:root{…}` 自定义 CSS 仍被保住）。
- 修复版 smoke 对该应用 `ok=true, errors=[]`（preflight 探针通过，无 "tailwind preflight missing"）。
- 截图 `docs/evidence/task-app-smoke.png`：卡片/按钮/筛选 pills 样式完整生效。

## 2 优先级筛选被替换成排序 —— 根因与修复
根因：用户原话只进 PM（≤600 字 PRD 压缩），code/test 只见 PRD 不见原话，Tester 对照 PRD 而非原始需求，修复轮甚至不带 PRD → 功能措辞漂移无人纠偏。
修复（pipeline.ts）：原始 prompt 以「用户原始需求（必须逐条实现，措辞不得替换，如"筛选"≠"排序"）」注入 code、test 与两条修复路径；PM prompt 要求核心功能保留用户原话措辞；Tester 清单改「逐条对照用户原始需求与 PRD 核对功能覆盖」。
证据（同 prompt「按优先级筛选任务（全部/高/中/低 筛选按钮）」）：
- PRD 含「筛选」、不含「排序」；核心功能 #2 明确"按优先级筛选…四个选项按钮"。
- 生成专门组件 `src/components/PriorityFilter.jsx`（filters=[全部/高/中/低]，`filterTasks()` 按 `task.priority===filter` 过滤），App 引用之。
- Tester VERDICT: PASS，且新增「需求逐条核对」表，#2 行明确写道"措辞为'筛选'非'排序'"。
- 截图可见「优先级筛选: 全部 0 / 高 0 / 中 0 / 低 0」筛选 pills（非排序控件）。

## 3 缺少编辑态版本恢复 —— 新增能力
根因：MinIO 每版本只存 dist 构建产物（压缩不可逆），无源码快照；版本卡仅「切换预览/重试」，无 restore 端点。
修复：
- 发布 saga `asset_binding` 阶段增存源码快照到 files 桶 `sources/{chat}/{v}/`（不改动六阶段契约）。
- 新增 `POST /api/v1/chats/{id}/versions/{v}/restore`（perm deployment:manage）：读快照 → 复用 `writeArtifactFiles` 写回沙箱 + tool_actions + Editor timeline + 推送 → bump revision + CHAT_UPDATE。
- 契约 `restoreResultSchema`（packages/protocol/publish.ts）+ 契约测试。
- 前端版本卡「恢复」按钮（window.confirm 确认覆盖 → 调端点 → 重载 timeline → 切 dev 预览）。
证据：
- 发布 v1 成功（六阶段全绿）。
- 制造漂移：`echo "// CORRUPTED-DRIFT" > src/App.jsx && rm src/components/PriorityFilter.jsx`。
- 调 restore → `restored_files=11`；工作区 App.jsx 复原（import React…）、PriorityFilter.jsx 回归、index.css 保留 tailwind import；Editor timeline 11 文件、App 无 CORRUPTED 且含 export default。
- 前端「恢复」按钮 + 确认框链路：点击后 revision 递增、无 restore-error。
- 旧版本（无源码快照）restore 返回明确错误「该版本无源码快照…无法恢复」（代码路径，未对旧版本实测）。

## 4 预览可读取主站会话 —— 异源隔离（ADR-0012，用户拍板独立端口方案）
根因：/preview、/pub 与主站同 IP:80 同源；凭据存 localStorage；iframe `allow-scripts allow-same-origin` 同源下形同虚设。
修复：Traefik 增 webpreview :8081 入口，preview/pub 路由迁入，:80 对 /preview /pub 301 跳转保旧链接；沙箱容器 entrypoints 改 webpreview（ensure 自动迁移旧标签，卷保留）；前端按 `location.hostname:8081` 构造预览/版本链接/封面；startDev 幂等。
证据（curl + 浏览器）：
- `http://localhost/preview/{chat}/` → 301 → `http://localhost:8081/preview/{chat}/`；`/pub/…` 同。
- `http://localhost:8081/pub/{chat}/v1/` → 200。
- 浏览器：iframe.src=`http://localhost:8081/preview/{chat}/`，iframeOrigin≠mainOrigin；`iframe.contentWindow.localStorage` 抛 `SecurityError: Blocked a frame with origin "http://localhost" from accessing a cross-origin frame` → 跨源读写双向阻断，预览无法再读主站 JWT。
- 版本卡封面/打开链接均指向 :8081。

## 5 附带修复：smoke 对非游戏应用假阴性（验证中发现）
现象：任务应用（无 canvas/游戏循环）被 smoke 断言 "gameplay frozen"（按方向键 DOM 不变是正常行为）→ Tester 虽判 PASS 但 `sm.ok=false` 触发空修复环烧积分（round 57 出现 3 轮 PASS-but-repair）。
修复：pipeline 传 `SANDBOX_KIND`（classifyKind 结果）给 smoke；smoke 仅对「小游戏」断言画面推进，网页应用/数据看板跳过该断言（其余错误/overlay/tailwind/FAQ 检查保留）。
证据：热拷修复版 smoke 进运行中沙箱，`SANDBOX_KIND=网页应用` 手动跑 → `ok=true, errors=[]`（此前同产物被误报 frozen）。
注：round 57 产物已验证完好后主动 stop 以节省积分；该 round 的多次 repair 系旧 smoke 假阴性所致，非产物缺陷。

## 验证汇总
- `pnpm verify` 全绿（5 包 typecheck + protocol 38 / server 10 测试 + lint）。
- 浏览器实测：样式截图、筛选 UI、跨源 SecurityError、恢复按钮链路。
- 未验证项：旧版本无快照 restore 的错误分支（代码路径）；L2 裸 dev 同源形态（隔离不在此形态验收）。

## ECS 公网复验（2026-11-29，用户放行 8081 后部署）
部署：tar 流式同步 /opt/atoms → 重建 sandbox 镜像 + `compose up -d --build server web traefik`（磁盘 68G free、0 在途 round 前置检查通过）。
- `http://8.133.250.15/pub/{chat}/v1/` → 301 → `:8081/pub/…`；`http://8.133.250.15:8081/pub/{chat}/v1/` → 200。
- `http://8.133.250.15/preview/{chat}/` → 301 → `:8081/preview/…`。
- 旧沙箱迁移：wake 旧项目 cb951601 → ensure 重建容器（卷保留）→ `docker inspect` entrypoints=`webpreview` → `:8081/preview/cb951601/` → 200。
- 浏览器公网工作台（07ffbb35）：iframe.src=`http://8.133.250.15:8081/preview/…`，iframeOrigin≠mainOrigin，`contentWindow.localStorage` 抛 SecurityError（跨源阻断）。
- 公网发布 v1（07ffbb35）→ 源码快照 → `POST versions/v1/restore` → `restored_files=16`。