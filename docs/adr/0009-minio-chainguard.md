# ADR-0009 · 对象存储镜像改用 Chainguard MinIO

- 状态：已采纳（2026-11-27）
- 关联：ADR-0001（单机 Compose）、ADR-0007（国内 ECS）

## 背景

MinIO 官方于 2026-09-11 将 `minio/minio`、`minio/mc` 从 Docker Hub 整体移除（所有 tag 404），`bitnami/minio` 同步消失；quay.io/minio/minio 自 2026-09-24 起拒绝匿名拉取（401）。国内镜像源（1ms.run/daocloud/xuanyuan）因此均无法提供官方 minio 镜像。项目社区版已于 2026-04 归档，存在未修复 CVE。

## 决策

`deploy/compose.yml` 的 minio 服务改用 `cgr.dev/chainguard/minio:latest`（Chainguard 持续维护构建，匿名可拉，S3 API 兼容，`MINIO_ROOT_USER/PASSWORD` 与 `server /data` 用法不变）。

## 后果

- Chainguard 为静态镜像（无 shell/curl）：移除容器级 curl healthcheck；minio 存活状态由 server 监控探针（HTTP `/minio/health/live`）覆盖，VERIFY §3 状态表不受影响。
- 首次启动需确认命名卷 `/data` 属主（镜像以 nonroot 65532 运行）；若权限拒绝，在 compose 中显式 `user: root` 或初始化 chown（实测后定）。
- ECS 首验需确认 cgr.dev 可达；不可达时回退方案：本机 `docker save` → ECS `docker load`（记录于 VERIFY）。
- 演示环境仅假数据（宪法第十条），冻结版/第三方构建的供应链风险可接受；生产化需重新评估对象存储选型。