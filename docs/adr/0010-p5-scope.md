# ADR-0010 · P5 范围裁剪（验收驱动）

- 状态：已采纳（2026-11-28）
- 关联：plan P5、宪法变更控制

## 决策

P5 以验收三条为硬边界：① free 限制 UI/API 一致拒绝；② viewer 只读；③ 分享链接免登录可看不可改。

实现：plans catalog + entitlements、每日免费额度幂等重置、demo 升级端点、邀请/接受/成员角色、RBAC batch-check、presence 头像、分享开关 + /share 只读页 + Explore + remix。

**后置（不在本期）**：
- Stripe 真实支付（plan 标注"可选"）：升级走 demo 端点直接改 plan 并发放额度，生产化接 Stripe 时替换该端点。
- 文件夹/收藏、automations 摘要（LLM 定时）：验收未要求，避免范围蔓延。
- race mode（P4 已后置）。

## 后果

- 升级无支付校验，仅限演示环境（宪法第十条：HTTP 演示仅假数据）；公网部署文档需注明。
- 后置项进入 P6 生态运营 backlog。