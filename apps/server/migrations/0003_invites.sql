-- P5：工作区邀请
CREATE TABLE IF NOT EXISTS invites (
  id bigserial PRIMARY KEY,
  workspace_id bigint NOT NULL,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','editor','viewer')),
  token uuid NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','revoked')),
  invited_by bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_invites_ws ON invites(workspace_id, status);

ALTER TABLE invites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON invites;
CREATE POLICY tenant_isolation ON invites USING (workspace_id = current_setting('app.current_workspace', true)::bigint);