# ADR-0001 · 单机 ECS 编排形态采用 Docker Compose

- 状态：accepted
- 日期：2026-11-27
- 决策点：D8

## 背景
交付要求为"单台 ECS 容器编排化部署 + 公网地址验收"。候选：Compose（单机声明式编排）与 k3s（单节点 k8s）。

## 决策
采用 **Docker Compose v2** 作为唯一编排层：traefik/web/server/worker/postgres/redis/minio + 动态沙箱兄弟容器（DooD，挂载 docker.sock 给 server/worker）。
健康检查、`restart: unless-stopped`、独立网络（edge/internal/sandboxes）、命名卷、镜像 git tag 回滚。

## 理由
- 单机场景下 k3s 控制面是纯开销：多一层排障面、验收路径变长，收益仅是"看起来像 k8s"。
- 服务无状态、状态外置（PG/Redis/MinIO/卷），镜像与 env 不变即可平迁 k3s/k8s（Traefik 规则换 IngressRoute），编排形态不构成架构锁死。
- 面试可讲清的技术点集中在 DooD 沙箱隔离、Traefik 动态 Host 路由、sleep/wake、saga 与对账回路，而非控制面运维。

## 后果
- deploy/compose.yml 为部署单一事实源；compose.dev.yml 为本机 L1 同构 profile。
- 若后续用户要求展示 k8s 能力：新增 ADR 迁移 k3s，不改服务代码。