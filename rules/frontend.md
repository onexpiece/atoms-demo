# Rules · 前端（apps/web）

适用：Nuxt3 + Pinia 前端。上位法：CONSTITUTION 第三、五、十条。

## 状态与契约
- 所有 API/Socket payload 类型来自 `packages/protocol`；store 内不得出现手写重复 DTO。
- stores 划分对齐 atoms：`chat / message / timeline / version / wallet / workspace / ui-layout`。
- 消息列表 sessionStorage 兜底缓存（key 含 chat_id + uid），重连/刷新先渲染缓存再对账。

## 流式与对账（强制）
- Socket.IO 客户端：`transports:["websocket"]`、query token、reconnection 10 次 1s→5s。
- 房间：join_chat/leave_chat 引用计数；ack 3s 超时标记 failed；重连 rejoin 全部房间。
- 对账回路：非工作态触发 `syncLatestMessages + refreshTimeline + getChat`；revision guard 防串话；3 次 `3s*2^n` 退避后停止并提示。
- `timeline:content` 渲染去重：Editor 按 `content_index` 单调递增丢弃回退包；Terminal 追加；Notebook 合并 outputs。

## 工作台交互（对齐调研 §4.3）
- block 切换必须写 URL `?block=`；布局偏好（messageWidth/collapsed）入 cookie；block pin 状态入 store+持久化。
- 消息 content 按 Quill Delta 渲染；`{action_data:{uuid}}` 占位渲染为工具卡片，点击跳转对应 block 并高亮。
- 版本卡片：cover + summary + 克隆/预览；反馈条 copy/like/dislike；建议 chips 点击填入输入框。
- 预览 iframe：dev 域名 503 时展示"唤醒中"并重试（previewRetry），不得白屏假死。
- 输入框：空内容发送置灰；quota 耗尽条与升级入口；`@agent`、`#文件` 提及菜单。

## 视觉与工程
- 组件级 CSS 拆分（对齐 atoms 首屏按需 css）；主题 light/dark 走 html class + cookie；i18n 路径前缀。
- 窄视口（<900px）移动布局：侧栏 slide panel、工作台单列。
- 关键性能自埋点：首屏 css ready / hydration / LCP、预览 iframe load 里程碑（命名对齐 appViewer*）。
- a11y：按钮 aria-label、焦点管理、弹窗 focus trap；不得仅靠颜色表达状态。

## 安全上下文降级（ADR-0002，公网全站 HTTP）
- 以 `window.isSecureContext` 判定：非安全上下文下隐藏语音输入（getUserMedia）、clipboard 写入回退为选中文本+提示、不注册 service worker。
- cookie 不设 `Secure`/`SameSite=None`；localhost 开发视为安全上下文，功能全开。
- 获得 https 域名后上述降级自动恢复，不得写死"永久禁用"。

## 管理面（apps/admin，ADR-0004）
- 独立应用 + 独立入口 `http://{ip}/admin/`（base=/admin/，ADR-0007）；业务 bundle 禁止 import admin 代码/路由/菜单；共享仅限 packages/ui 与 packages/protocol。
- 与业务同源（IP 直连形态）：storage key 命名空间隔离（`atoms.admin.*` vs `atoms.*`），cookie 若用则 Path=/admin；4403 统一跳无权限/登录页，不得静默失败。
- 路径前缀 base 硬约束：web router base=/、admin base=/admin/、沙箱 Vite base=/preview/{chat}/、发布构建 base=/pub/{chat}/{v}/；资源与 HMR 路径必须与 base 一致。预览/发布产物经独立 :8081 异源入口访问（ADR-0012）：前端以 `location.hostname:previewPort` 构造预览/版本链接/封面，主站 :80 不服务生成代码（旧链接 301）。
- 监控页：overview 10s 轮询状态表 + series 时序图；服务 down 红态与队列积压 banner；禁止直连 Prometheus/Grafana。
- 用户禁用/模型禁用等破坏性操作必须二次确认 + 展示审计落库提示；表单 zod 校验。

## 禁止
- 禁止在组件里直接 fetch 裸 URL 字符串拼 API；统一走 protocol 客户端。
- 禁止用轮询替代 socket 主通道（轮询只允许作为对账回路的一部分）。