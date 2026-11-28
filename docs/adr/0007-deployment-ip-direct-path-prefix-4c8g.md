# ADR-0007 · 部署形态定稿：国内 region + IP 直连 + 路径前缀 + 4C8G 容量档

- 状态：accepted
- 日期：2026-11-27
- 决策点：D4（地址形态）、D9（规格）
- 取代关系：取代 ADR-0002 的 nip.io 地址形态、ADR-0004 的独立 Host 入口形态、ADR-0005 的指标保留期默认值；其余条款继续有效。

## 背景
用户选定 **4C8G 预算档** 与 **国内 region + IP 直连降级**（免域名、免境外延迟）。nip.io 子域名形态在国内 region 有备案拦截风险，故放弃；改为单 IP Host + 路径前缀。

## 决策
### 地址形态（全站 HTTP，固定 EIP）
```
主站/工作台   http://{ecs_ip}/
管理入口      http://{ecs_ip}/admin/              独立应用 apps/admin，base=/admin/
dev 预览      http://{ecs_ip}/preview/{chat_id}/   沙箱 Vite base 注入同前缀（含 HMR）
发布版本      http://{ecs_ip}/pub/{chat_id}/v1/    不可变静态，publish-proxy 映射 MinIO 前缀
latest 别名   http://{ecs_ip}/pub/{chat_id}/latest/
```
Traefik :80 路由：默认→web；`PathPrefix(/api,/socket.io)`→server；`PathPrefix(/admin)`→admin（不 strip）；`PathPrefix(/preview/{chat})`→对应沙箱容器（不 strip）；`PathPrefix(/pub/{chat}/{v})`→server publish-proxy。

### 容量档（4C8G 生效配额）
- 沙箱并发 2 / 构建并发 1 / 活跃 round 10 / 注册容量 50。
- swapfile 4G（swappiness=10）作 OOM 保险；prometheus 保留 3d、内存限额 300M；cadvisor 150M。
- 其余购置项不变：100G ESSD 数据盘（Docker data-root 迁移）、固定 EIP、按量流量峰值 100Mbps、Ubuntu 22.04、安全组只开 80 + 22 限用户 IP。

## 理由
- 国内 region 访问延迟低、DashScope 同域出站快；纯 IP Host 一般不触发备案拦截（**残留策略风险**：若云/运营商策略对 IP:80 也拦截，回退境外 region 或备案域名，需新 ADR）。
- 路径前缀保住"单端口 80 + 免域名 + 全站 HTTP 可验收"，代价是 URI 与 atoms.dev 子域名形态不同构（对标差异需在演示话术声明）。
- 4C8G 以配额换稳定：构建与沙箱撞车时靠并发上限 + swap 兜底，而非靠内存余量。

## 后果
- **base 注入成为硬约束**：web router base=/、admin base=/admin/、沙箱 Vite base=/preview/{chat}/、发布构建 base=/pub/{chat}/{v}/；资源/HMR/socket 路径必须与 base 一致（rules/frontend、rules/backend 已同步）。
- **admin 与业务同源**（不再异源）：storage key 命名空间隔离（`atoms.admin.*` vs `atoms.*`）、cookie 若用则 Path=/admin；"独立入口"由独立应用 + 独立 URL + platform_role 守卫保证，而非源隔离。
- publish-proxy 由 Host 映射改为**路径映射** MinIO 不可变前缀；版本 link 字段存路径形态 URL。
- 升级路径：日后获得备案/境外域名 → 新 ADR 切回子域名形态（Traefik 规则 + base 配置切换，服务代码不变）。
- 压测与容量演练在 4C8G 档按上述配额执行；超出配额的演示需求先升配或新 ADR。