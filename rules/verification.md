# Rules · 验证与部署

适用：所有"完成"声明。上位法：CONSTITUTION 第十条。

## 本机环境事实（Windows）
- 已选定模式 L1（ADR-0003）：Docker Desktop(WSL2) **尚未安装**；安装完成（`docker version` 通过）前，本地只验证 local-process 沙箱与 web/server 进程，容器/compose/Traefik 首验在 ECS。
- 安装于 P0 开工时执行，先提示重启/管理员授权；失败回退 L2（ECS infra + SSH 隧道 + pnpm dev）。
- 公网验收为全站 HTTP 演示环境（ADR-0002）：只用假账号假数据；非安全上下文功能降级按 rules/frontend.md 实测确认。
- 停止后台 dev 服务时 TaskStop 只杀 npm 包装进程：必须用 `Get-CimInstance Win32_Process` 按 CommandLine 过滤出 node 子进程精确 PID 后 taskkill；禁止按端口批量杀进程。
- Qoder 内置浏览器常无 attached viewport：click/fill 可能报 NATIVE_BROWSER_VIEWPORT_UNAVAILABLE；改用 `evaluate_script`（native value setter + dispatch input/change）驱动 UI，用 take_snapshot / wait_for / list_console_messages 断言；同文案按钮用 class 区分。

## 验证层级（缺一不可声明完成）
1. `pnpm verify`：typecheck + lint + protocol 契约测试 + 单测。
2. 浏览器实测：当前分期演示路径 golden path + 边界（断线 10s 恢复、quota 耗尽、空态、503 唤醒、stop 生效）。
3. 容器链路：ECS 按 `deploy/VERIFY.md` 清单执行并记录输出；本机不得宣称已验证容器行为。
4. 无法验证的项：在汇报中显式列"未验证"，并给出原因与补验步骤。

## 演示路径脚本
- `scripts/demo-path-1.md`（P1 闭环）、`demo-path-2.md`（P2 发布）、`demo-path-3.md`（P3 管理面+监控：注册→admin 禁用→模型热生效→kill worker 自愈）、`demo-path-4.md`（P4 团队）逐步写明操作与期望断言。
- 每次分期收尾按脚本走一遍并截图/录屏存 `docs/evidence/`（不入库 secrets）。

## 部署
- ECS compose：pg / redis / minio / server / web / traefik；wildcard TLS 用 DNS-01；域名缺失走 nip.io 降级并在 ADR 记录。
- 部署文档必须含：前置条件、命令、健康检查、回滚步骤、首验清单；禁止"应该能跑"式描述。
- 生产 secrets 走环境变量/secret 文件，不进仓库；.env.example 只留占位。