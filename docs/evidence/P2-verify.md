# P2 集成验证证据（本机 L1 · compose.dev · 演示路径 2）

日期：2026-11-28 · 环境：同 P0/P1
判据：plan P2 验收（演示路径 2，地址形态按 ADR-0007 路径前缀）· 宪法第十条。

## 1. 协议级断言（node deploy/scripts/p2-assert.mjs http://localhost）

**14/14 PASS**（真实 qwen-max 轮 + 发布 saga + fork 续迭代）：

```
PASS  publish 返回版本号 v1
PASS  发布成功 success
PASS  saga 六阶段全 success  db_snapshot,build,asset_binding,security_scan,version_create_notify,quota
PASS  version:create/update/complete 推送  1/8/1 stages=6（阶段实时可见）
PASS  link 形态 /pub/{chat}/{v}/
PASS  发布页 HTTP 200 + HTML
PASS  JS 产物 200 + immutable 缓存头  public, max-age=31536000, immutable
PASS  latest 指向同版本内容 200
PASS  cover 截图可访问 200（沙箱内 chromium + playwright-core 真实截图）
PASS  发布扣费 0.5 credit（ledger reason=publish）
PASS  fork 成功且复制文件 files=8（base64 二进制安全）
PASS  fork 预览 200
PASS  fork 内容与源一致
PASS  fork 后可继续迭代 ready
```

## 2. 休眠→唤醒实测（node deploy/scripts/p2-wake.mjs + DB 老化触发真实 sweeper）

```
UPDATE sandboxes SET last_active_at = now() - interval '11 minutes'
（60s 周期 sweeper 命中）→ container-state=exited
preview-before-wake=404
POST /api/v1/chats/{id}/wake → code=0
preview-after-wake=200
```

**形态差异记录**：休眠期 Traefik docker provider 剔除 stopped 容器路由，请求落到 web 兜底返回 **404**（atoms 为 503）。前端 `probeAndWake` 对任何非 200 触发 wake+重试，体验等价；若需严格 503 语义须改 /preview 走 server 代理（牺牲 HMR 直达），权衡后保留直达方案。

## 3. 实现要点对照 rules

- saga 阶段顺序固定、逐阶段落 version_stages + socket version:update{stage} 推送；失败阶段可 retry（仅 failed 可重试）
- 产物不可变前缀 `{chat}/{version}/`（MinIO publishes 桶）；latest 由代理解析不复制；版本路径 immutable 缓存头、latest no-cache
- 二进制产物 base64 argv 传输（防 utf8 转码破坏 + 防 shell 注入）；单文件 5MB/总 50MB/500 文件上限
- security_scan 简化：外链脚本 + eval 启发式告警（不阻断）
- build 自愈：Agent 误建 postcss/tailwind v3 配置时移除重试一次；系统提示词同步禁止
- 沙箱空闲 10min sweeper（60s 周期）；wake 端点回写 sandboxes 状态
- fork：find 排除 node_modules/dist → base64 逐文件复制 → Traefik 真实路径就绪探针（消除路由传播竞态）
- cover：沙箱镜像内置 chromium（apk）+ playwright-core，截图 dev URL（/preview base），PNG 入对象存储

## 4. 本轮发现并修复的缺陷

| # | 缺陷 | 修复 |
|---|---|---|
| 1 | consume_credits bigint 列写入 0.5 → saga 失败 | 存整数 quota，读取时 ÷1e5 |
| 2 | /pub、/preview 代理误注册在 /api/v1 前缀下，公网路径不匹配 | 移出为根路径 registerPubProxy/registerPreviewProxy |
| 3 | Agent 生成 CommonJS postcss.config.js 破坏 vite build | 提示词禁止 + build 阶段针对性自愈 |
| 4 | cover 截图用 /pub base 打 dev server → 404 | 改用 handle.basePath（/preview） |
| 5 | fork 后立即访问 502（vite 重启 + Traefik 传播延迟） | fork 返回前按驱动形态探测真实路径就绪 |

## 5. 未验证项（显式声明）

- UI 视觉实测未做（MCP 浏览器断连）：发布按钮/版本卡/阶段 chips/预览源切换/fork 按钮已实现且 vue-tsc 通过，待人工体验。
- 发布失败→retry 端点实现但未实测自然失败场景（build 自愈后难以自然触发）。
- 自定义域名（plan 可选项）未实现。
- 沙箱镜像 1.9GB（含 chromium），ECS 首验需确认磁盘与拉取时间；cgr.dev/minio 替代见 ADR-0009。
- HMR websocket 经 Traefik 升级转发仍未显式断言（同 P1）。