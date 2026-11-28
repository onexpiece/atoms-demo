-- P1：round 状态机 + chat revision（对账 guard）
CREATE TABLE IF NOT EXISTS rounds (
  round_id bigserial PRIMARY KEY,
  chat_id text NOT NULL,
  workspace_id bigint NOT NULL,
  user_id bigint NOT NULL,
  attempt int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','stopped','failed','completed')),
  reason text CHECK (reason IS NULL OR reason IN ('user_stop','budget_exceeded','llm_error','sandbox_error','internal_error')),
  prompt text NOT NULL,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rounds_chat ON rounds(chat_id, round_id DESC);
CREATE INDEX IF NOT EXISTS idx_rounds_active ON rounds(workspace_id, status) WHERE status IN ('queued','running');

ALTER TABLE rounds ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON rounds;
CREATE POLICY tenant_isolation ON rounds USING (workspace_id = current_setting('app.current_workspace', true)::bigint);

ALTER TABLE chats ADD COLUMN IF NOT EXISTS revision bigint NOT NULL DEFAULT 0;

ALTER TABLE sandboxes ADD COLUMN IF NOT EXISTS base_path text NOT NULL DEFAULT '';
ALTER TABLE sandboxes ADD COLUMN IF NOT EXISTS dev_url text NOT NULL DEFAULT '';