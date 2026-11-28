# P1 集成验证证据（本机 L1 · compose.dev · 演示路径 1）

日期：2026-11-28 · 环境：同 P0（Windows + Docker Desktop 29.9.3 / WSL2）
判据：plan P1 验收（演示路径 1）· 宪法第十条：未覆盖项不得宣称已验证。

## 1. 协议级断言（node deploy/scripts/p1-assert.mjs http://localhost）

**16/16 PASS**（3 轮真实百炼 qwen-max 调用 + socket.io-client 仿真前端）：

```
PASS  join_chat ack ok ≤3s
PASS  round1 completed (ready)
PASS  socket msg:create ≥1
PASS  socket think 文本流 (msg:update 含 insert)  38 次增量
PASS  timeline start/content/end 成对  3/3/3
PASS  chat:update 推送 ≥1（working 推送可能早于 join，由对账覆盖）
PASS  消息含 think 文本 + 工具卡片  text=true cards=3
PASS  block_timeline 快照 ≥1
PASS  preview HTTP 200
PASS  余额正确扣减  1500000 -> 1402780
PASS  断线重连 rejoin ack
PASS  断线 10s 对账后消息不丢  missing=0
PASS  消息不重（id 唯一）
PASS  刷新完整回放（≥4 条消息）
PASS  stop 返回 stopped/user_stop
PASS  stop 后 chat 回 ready
```

断线测试方法：第二轮 run 进行中主动 disconnect socket 10s（错过全部推送）→ 重连 rejoin → `messages?since_id=maxKnown` 对账 → 与全量快照比对：0 丢失、id 无重复。

## 2. 演示路径 1 指定场景（卡丁车 prompt）

prompt：`做一个竞速卡丁车游戏：俯视角 canvas 赛道，方向键控制小车加速转向，有计时和圈数显示`

- chat `61d0d23c-976a-4aae-ae5b-81820f9bf3fe`，**64s 完成**，5 次工具调用：
  terminal_run_command ✓ / editor_write ✓ / editor_edit_file_by_replace ✗（old_string 不匹配）/ editor_write ✓（Agent 自行恢复）/ editor_write ✓
- think 流完整：计划说明 → 失败解释 → 完成总结（协议断言已验证增量推送）
- preview `http://localhost/preview/{chat}/` **HTTP 200**（Traefik 直达沙箱容器，Vite base 注入正确，react-refresh 路径带前缀）
- 扣费 1500000 → 1212240（2.88 credits），ledger 落库

## 3. 实现要点对照 rules

- 落库→推送→回 LLM 顺序强制（orchestrator 工具分支单事务内先 INSERT tool_actions/block_timeline 再 emit）
- timeline:content 按 content_index 单调去重（protocol mergeTimelineContent，前端 store 复用）
- 对账回路：非工作态 watch 触发 syncLatestMessages+refreshTimeline+getChat，revision guard，3 次 3s*2^n 退避（useSocket.reconcile）
- 消息 sessionStorage 兜底（key 含 chat_id+uid）；重连 rejoin 全部房间
- round 预算 40 工具/8min/65536 tokens；stop 经 Redis 标志 + AbortController 中断流
- 计量：prompt 20 / completion 60 quota每token，扣减与消息落库同事务；耗尽推 quota:daily_exhausted
- 沙箱：docker-local DooD，no-new-privileges + cpu1.0/mem1.5G/pids256，持久卷，Traefik 标签直达（HMR 路径保留）
- RLS：rounds 表 tenant_isolation（0002 迁移）；业务事务全部 withWorkspace

## 4. 本轮发现并修复的缺陷

| # | 缺陷 | 修复 |
|---|---|---|
| 1 | 文本段双重 push（流式修改 + 流末再 push）| liveOp 引用单点维护 |
| 2 | qwen-max 直奔工具无 think 文本 | 系统提示强制"计划+总结"两段文字 |
| 3 | stop 空 body + CT:json → Fastify 400 | addContentTypeParser 容忍空 body |
| 4 | `SET LOCAL app.current_user` 保留字（P0 末发现，P1 事务依赖）| 已在 P0 修复，P1 全程 withWorkspace 验证 |

## 5. 未验证项（显式声明）

- **UI 视觉实测未做**：MCP 浏览器服务断连。工作台页面（消息流/工具卡/Editor/Terminal/预览 iframe/余额条/停止按钮）已实现且 vue-tsc 通过，协议层全覆盖，但浏览器渲染与交互待人工体验 `http://localhost/` 或浏览器工具恢复后补测。
- HMR websocket 经 Traefik 的升级转发未显式断言（preview HTTP 200 已验证；Vite client ws 路径带 base 前缀，理论可达）。
- local-process 驱动仅 typecheck，未运行时实测（本机验证走 docker-local）。
- 沙箱空闲 10min 自动 sleep  sweeper 属 P2；wake 端点已实现但未做休眠→唤醒实测。
- screenshot（playwright）P2 引入。
- 卡丁车"可玩性"（键盘操控手感）需人工在预览中确认。