# P5 集成验证证据（本机 L1 · 商业化与协作）

日期：2026-11-28 · 环境：同 P0–P4
判据：plan P5 验收三条 + ADR-0010 范围 · 宪法第十条。

## 1. 协议级断言（node deploy/scripts/p5-assert.mjs http://localhost）

**14/14 PASS**：

```
PASS  分享开关 → public + share_url
PASS  免登录分享页可读  msgs=2
PASS  免登录写被拒 4401
PASS  Explore 含公开项目
PASS  remix 成功  files=8
PASS  remix 归属 B 工作区
PASS  邀请创建 / 接受邀请（viewer）
PASS  viewer 可读 / 写被拒 4403
PASS  batch-check viewer 权限矩阵 {chat:read:true, chat:write:false, deployment:manage:false}
PASS  presence 双用户可见  users=2
PASS  升级 pro + 额度奖励
PASS  pro 并发 2 不再 429
```

验收三条对照：
- **free 限制 UI/API 一致拒绝**：P3 已验 429 + 工作台 quota-bar/升级按钮渲染；升级 pro 后并发 2 放行 ✓
- **viewer 只读**：读 0 / 写 4403 / batch-check 矩阵 ✓
- **分享免登录可看不可改**：anon 读 200 / anon 写 4401 ✓

## 2. 每日免费额度重置幂等（DB 老化触发真实定时器）

```
UPDATE wallets SET reset_at = now() - interval '1 minute'
70s 后：balance 2138820 → 7138820（+50 credits，pro 档），ledger daily_reset=1
再 65s 二次扫描：daily_reset 仍=1，余额不变
PASS daily-reset idempotent
```

## 3. 浏览器 UI 实测（browser-use）

- Explore 页：公开项目卡（标题/作者/版本数）→ 点击进入分享页
- 分享只读页：角色归属消息 + 工具卡 + "只读分享"徽章 + Remix 按钮；**Remix 点击→新 chat "Remix: …" 导航成功**
- 工作台 presence 头像（在线成员首字母圆标）✓
- 首页工作区面板：成员 chips（owner 角色）、邀请表单（邮箱+角色）→**邀请链接生成**、升级 Pro 按钮、Explore 入口 ✓
- login?invite=token 接受邀请并切换工作区（协议断言覆盖 accept 链路）

## 4. 实现要点

- plans catalog 单一事实源（protocol PLAN_CATALOG），chats 并发守卫改引用 catalog
- 邀请：invites 表（0003 迁移 + RLS）、token uuid、accept 幂等（ON CONFLICT DO NOTHING）、仅 owner/admin 可邀请
- presence：socket join/leave/disconnect 维护房间成员表，presence:update 广播（protocol payload 校验）
- 分享：access_mode 开关 + /share/{chat} 免登录只读 API + Explore（public 列表）+ remix（跨租只读源→本租写入，复用 fork 机制）
- demo 升级（ADR-0010）：改 plan + 10 credits 奖励 + daily_free_quota 升档，无真实支付

## 5. 未验证项（显式声明）

- Stripe 真实支付、文件夹/收藏、automations 摘要：ADR-0010 后置。
- 邀请邮件发送未实现（演示直接展示链接）。
- presence 头像 UI 仅单用户浏览器验证（双用户由协议断言覆盖）。
- 多工作区切换 UI（接受邀请后 storage 切换已实现，未做多 ws 下拉）。