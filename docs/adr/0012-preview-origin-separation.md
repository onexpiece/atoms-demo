# ADR-0012 · 预览/发布产物异源隔离：独立 :8081 入口

- 状态：accepted
- 日期：2026-11-29
- 决策点：预览沙箱与主站的源隔离（测试反馈"预览还能读取主站会话"）
- 取代关系：修订 ADR-0007 的地址形态（preview/pub 迁出 :80）与安全组清单（增开 8081）；其余条款继续有效。

## 背景
ADR-0007 选定单 IP + 路径前缀 + 全站 HTTP，主站与 `/preview/{chat}/`、`/pub/{chat}/{v}/` **同 IP 同 80 端口同源**。主站会话凭据（`atoms.token` 等）存 localStorage（origin 级共享，路径前缀不构成边界）。工作台 iframe 虽声明 `sandbox="allow-scripts allow-same-origin …"`，但同源下 `allow-scripts + allow-same-origin` 组合等于未沙箱化：生成代码可经 `window.parent.localStorage` 直读主站 JWT，或带凭据调 `/api/v1`。测试反馈确认该隔离风险属实。

曾评估的替代方案与否决理由：
- **仅去掉 `allow-same-origin`**（预览变不透明源）：免改部署，但不透明源下生成应用自身 localStorage/IndexedDB 抛 SecurityError，任务/待办类应用持久化失效、Vite HMR ws 因 Origin:null 被拒——以功能回归换隔离，否决。
- **cookie path 作用域 / HttpOnly**：同源 fetch 仍会携带 cookie 调 `/api`，path 作用域挡不住同源请求，否决。
- **postMessage 存储桥**：localStorage 同步 API 无法用异步 postMessage 实现，需异步 bootstrap 注入，复杂且 pub 新窗口无父页，否决。

## 决策
**预览与发布产物迁到独立端口 :8081（异源），主站 :80 不再服务任何生成代码。**
```
主站/工作台   http://{host}/            （:80，仅 web/api/admin）
dev 预览      http://{host}:8081/preview/{chat_id}/
发布版本      http://{host}:8081/pub/{chat_id}/v1/   （latest 同）
旧链接兼容    http://{host}/preview|pub/…  —301→  http://{host}:8081/…（permanent redirect 保留可达）
```
- Traefik 增 `webpreview` entrypoint :8081；`/pub` router 与沙箱容器 router 的 entrypoints 改 `webpreview`；:80 上以高优先级 redirect router + `redirectregex` middleware 把 `/preview`、`/pub` 301 到 :8081。
- 前端 `runtimeConfig.public.previewPort`（compose 注入 `NUXT_PUBLIC_PREVIEW_PORT=8081`）；BlockPanel 以 `location.hostname:previewPort` 构造预览/版本链接/封面 URL。`previewPort=0` 时为 L2 裸 dev 降级形态，保持同源相对路径（devProxy），隔离不在该形态验收。
- iframe `sandbox` 属性保留：跨源后 `allow-same-origin` 仅指 iframe 自身源（:8081），与主站（:80）不同源，`window.parent` 访问被浏览器阻断；生成应用自身 localStorage/HMR 完全不受影响。
- 沙箱驱动 `ensure()` 迁移旧入口标签：entrypoints 非 webpreview 的旧容器重建（命名卷保留，/app 工作区数据不丢）。
- `startDev` 幂等（先探活再 spawn），wake/restore 重复调用不再产生多余 vite 进程。

## 理由
- 源（scheme+host+port）是浏览器唯一可靠的存储/脚本边界；端口异源在"单 IP、免域名、全站 HTTP"约束下是成本最低的根治方案，对齐 atoms.dev 预览子域异源架构。
- 旧链接 301 保留可达，README/证据/分享链接不失效。
- 生成应用持久化与 HMR 零回归（同源自身源不变）。

## 后果
- **安全组需增开 8081**（ECS 一次性用户操作）；未放行前公网 :8081 不可达，本地 L1 已完整验证。
- 公网预览/发布链接形态变为 `http://{ip}:8081/…`；演示话术与 README 同步声明。
- 主站 :80 不再服务生成代码，"新窗口/打开链接"均指向 :8081，杜绝顶层导航到同源生成页读取凭据的路径。
- L2 裸 dev（无 Traefik）预览仍同源，属开发降级形态，隔离验收以 L1/ECS 为准。
- 既有沙箱容器在下次 ensure/wake 时自动迁移入口标签；发布产物与源码快照不受影响。