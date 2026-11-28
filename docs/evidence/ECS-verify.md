# ECS 公网首验证据（8.133.250.15 · Alibaba Cloud Linux 3 · 4C8G）

日期：2026-11-28 · 判据：deploy/VERIFY.md §0–§4 · 宪法第十条。

## 0. 前置

- SSH：root + 临时 askpass（密码不落盘；**建议轮换该密码并改密钥登录**——密钥安装未获授权未执行）
- Docker CE 26.1.3 + Compose v2.27（阿里云 yum 源）；registry-mirrors：用户阿里云加速器 + 经用户授权的 docker.1ms.run / docker.m.daocloud.io（个人加速器对未缓存 tag 返回 manifest unknown，实证后授权备用）
- swap 4G（swappiness=10，fstab 持久，reboot 后仍在）✓
- 安全组 80 公网可达 ✓；22 当前公网开放（**建议收紧到管理 IP**）
- .env：ECS 专用全新随机 secrets；PUBLIC_BASE_URL=http://8.133.250.15；百炼 key 复用（仅存 ECS .env，chmod 600）
- 数据盘：无独立数据盘，data-root 默认系统盘（40G，剩余 25G）——记录偏差

## 1. 起栈与迁移

- 沙箱镜像 atoms-sandbox:latest（chromium+noto-cjk+gamekit+examples+smoke）ECS 构建成功（首次构建失败被管道掩盖，重跑定位并通过）
- compose 10 容器 Up；migrate 0001/0002/0003 applied；seed-admin id=1
- 修复：启动孤儿轮回收在新库未迁移时崩溃 → to_regclass 守卫

## 2. 公网行为断言（从本机对 http://8.133.250.15 跑脚本）

- **p0 11/11 PASS**：注册/重复邮箱 4001/4401/4403/租户头 4001/限流 429/禁用 4403/审计
- **p1 16/16 PASS**：join ack、think 流 17 增量、timeline 2/2/2、工具卡、preview 200、扣费、断线 10s 对账不丢不重、刷新回放、stop/user_stop
  - 修复两处：ECS .env LLM_API_KEY 空（ssh 不转发环境变量）→ 显式写入；p1 脚本 role 断言过时（P4 后 Engineer）→ 兼容 assistant/Engineer
- **p2 14/14 PASS**：发布 saga 六阶段、version 推送 1/8/1、/pub/{chat}/v1/ 200 + immutable、latest 200、cover 200、扣费、fork 12 文件 + 续迭代

## 3. 监控面

- 容器健康：postgres/web/cadvisor healthy；Prometheus/traefik/node-exporter/minio Up
- admin 监控/审计经公网 admin 入口可用（p0 断言覆盖 admin 链路）

## 4. 韧性与回滚（用户逐项授权后执行）

- 停/起自愈：stop server → API 404（traefik 无后端）→ start → 401 envelope 恢复 ✓
- 回滚演练：tag atoms-server:rollback → override 切换 → 401 正常 → 移除 override 切回 latest → 401 ✓
- **reboot 自愈**：reboot 后 1 分钟内 10 容器全 Up、swap 持久、公网 / 200 ✓
- prune 定时：crontab 每日 04:00 docker image prune -f（用户授权）✓

## 5. 交付地址

- 业务前台：http://8.133.250.15/
- 管理台：http://8.133.250.15/admin/（admin@atoms.demo，密码仅部署方持有，不入库不入档）
- 发布页形态：http://8.133.250.15/pub/{chat_id}/v1/ 与 /latest/
- 分享页：http://8.133.250.15/share/{chat_id}

## 6. 安全待办（建议用户执行）

1. 轮换 root 密码（已出现在会话中）；改密钥登录（需授权安装公钥）
2. 安全组 22 收紧到管理 IP
3. 生产化前：HTTPS/域名、Stripe 真实支付、coder 模型 key（ADR-0010/0011 后置项）