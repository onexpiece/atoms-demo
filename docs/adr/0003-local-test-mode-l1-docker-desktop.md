# ADR-0003 · 本机测试模式 L1：安装 Docker Desktop(WSL2) 实现容器同构验证

- 状态：accepted
- 日期：2026-11-27
- 决策点：D7

## 背景
本机 Windows 当前无 Docker，宪法第十条原前提为"本机无 Docker，容器首验在 ECS"。用户要求本机可测试运行，并在知悉"需安装系统软件、可能重启"的前提下选择 L1。

## 决策
- 安装 **Docker Desktop（WSL2 后端）**；启用 WSL2（`wsl --install`，如未启用）。
- 本机运行 `deploy/compose.dev.yml`：与 ECS 同镜像同拓扑；沙箱走本机 docker；预览 host 用 `*.localhost`（浏览器原生解析 127.0.0.1），http 即可（localhost 安全上下文豁免）。
- **安装执行时点 = P0 开工时**，执行前向用户提示可能需要的重启与管理员授权；安装完成后以 `docker version` + `docker compose version` + 一个 hello-world 容器作为通过判据。
- 据此修订宪法第十条前提与 rules/verification.md（用户已通过选择 L1 授权该修订）。

## 理由
- 本机与 ECS 同构可把容器沙箱、Traefik 动态路由、sleep/wake、compose 自愈全部纳入本地回归，显著降低"ECS 首验才发现问题"的返工成本。
- L2（免安装隧道）保留为 Docker Desktop 安装失败/被拒时的降级路径，不删除其文档与 SandboxDriver local-process 实现。

## 后果
- 安装完成前：一切容器结论仍以 ECS 首验为准，不得宣称本机已验证容器行为。
- 本机资源占用上升（WSL2 VM + 容器）；compose.dev profile 默认限制沙箱并发 1、构建并发 1。
- 若安装导致系统异常：回退 = 卸载 Docker Desktop、禁用 WSL 可选功能，回到 L2；该回退不需要新 ADR（属本 ADR 既定降级路径）。