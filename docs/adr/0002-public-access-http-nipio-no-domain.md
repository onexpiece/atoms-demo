# ADR-0002 · 无自有域名：全站 HTTP + nip.io 泛解析作为公网验收形态

- 状态：accepted
- 日期：2026-11-27
- 决策点：D4

## 背景
公网验收需要可分享地址。wildcard TLS 需控制 DNS zone（DNS-01）；用户当前无自有域名。候选：
1. 购买域名 + 阿里云 DNS DNS-01 wildcard（推荐但需额外资源）；
2. 单域名路径前缀 `/preview/{chat}/` + HTTP-01 单证书（https，URI 与 atoms 不同构）；
3. nip.io 泛解析全站 HTTP（免域名，URI 与 atoms 同构，但明文）。

## 决策
> 地址形态部分已被 ADR-0007 取代（国内 region + IP 直连 + 路径前缀）；本 ADR 的"全站 HTTP、明文代价、非安全上下文降级"条款继续有效。

用户选择 **方案 3：全站 HTTP + nip.io**。Traefik 仅监听 :80，不配置 certresolver；安全组只开 80。
地址形态：
```
主站        http://{ecs_ip}.nip.io
dev 预览    http://c1-{chat_id}-preview.app.{ecs_ip}.nip.io
发布版本    http://{uid}-{chat_id}-1-v1.app.{ecs_ip}.nip.io
latest      http://{uid}-{chat_id}-1-latest.app.{ecs_ip}.nip.io
```

## 理由与已知代价（用户知情选择）
- 免域名成本，且 Host 形态与 atoms.dev 的 wildcard 子域名同构，利于对标演示。
- **明文传输**：登录凭据与 Bearer token 可被链路嗅探 → 仅演示用途、仅一次性假账号假数据；禁止录入真实个人/业务数据。
- **非安全上下文**（http 非 localhost）：`getUserMedia`（语音输入）、`navigator.clipboard`、service worker 不可用 → 前端按 `window.isSecureContext` 隐藏或回退（rules/frontend.md）。
- cookie 不得设置 `Secure`/`SameSite=None`；nip.io 不在 PSL，所有子域同 site，iframe 场景按 same-site 处理。
- DashScope key 仅存服务端、出站 HTTPS，不经明文链路下发。

## 后果
- **region 约束**：nip.io 为未备案域名，国内 region ECS 的 80 端口可能被备案拦截 → 推荐境外 region（免备案）；国内 region 需已备案域名或降级路径前缀（待用户选定 region 后落 ADR）。nip.io 主机名内嵌公网 IP → 必须固定 EIP。
- 验收交付物 = 主站地址 + 一条已发布项目公网链接 + deploy/VERIFY.md 记录；文档与演示话术需声明"HTTP 演示环境"。
- 升级路径：日后获得域名 → 新 ADR 切换 DNS-01 wildcard + https，Traefik 加 entrypoint 与 certresolver，服务代码不变；前端安全上下文降级逻辑自动失效恢复全功能。