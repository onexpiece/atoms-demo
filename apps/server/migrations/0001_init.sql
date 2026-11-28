CREATE TABLE IF NOT EXISTS schema_migrations (
  name text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id bigserial PRIMARY KEY,
  username text UNIQUE NOT NULL,
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  platform_role text NOT NULL DEFAULT 'user' CHECK (platform_role IN ('user','admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  lang text NOT NULL DEFAULT 'zh',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workspaces (
  id bigserial PRIMARY KEY,
  owner_id bigint NOT NULL REFERENCES users(id),
  name text NOT NULL,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro','max')),
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id bigint NOT NULL REFERENCES workspaces(id),
  user_id bigint NOT NULL REFERENCES users(id),
  role text NOT NULL CHECK (role IN ('owner','admin','editor','viewer')),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS wallets (
  user_id bigint PRIMARY KEY REFERENCES users(id),
  balance_quota bigint NOT NULL DEFAULT 0,
  daily_free_quota bigint NOT NULL DEFAULT 0,
  reset_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chats (
  chat_id text PRIMARY KEY,
  workspace_id bigint NOT NULL,
  owner_id bigint NOT NULL,
  title text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'ready',
  access_mode text NOT NULL DEFAULT 'private' CHECK (access_mode IN ('public','private')),
  config jsonb NOT NULL DEFAULT '{}',
  fork_from text,
  pinned_version text,
  version_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id bigserial PRIMARY KEY,
  chat_id text NOT NULL,
  workspace_id bigint NOT NULL,
  round_id bigint NOT NULL,
  attempt int NOT NULL DEFAULT 0,
  role text NOT NULL,
  type text NOT NULL,
  content jsonb NOT NULL DEFAULT '[]',
  action_datas jsonb NOT NULL DEFAULT '[]',
  metadata jsonb NOT NULL DEFAULT '{}',
  version text,
  uuid uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tool_actions (
  id bigserial PRIMARY KEY,
  chat_id text NOT NULL,
  workspace_id bigint NOT NULL,
  message_uuid uuid,
  uuid uuid UNIQUE NOT NULL,
  command_name text NOT NULL,
  src_path text NOT NULL DEFAULT '',
  file_key text NOT NULL DEFAULT '',
  block_type text NOT NULL,
  status text NOT NULL DEFAULT 'running',
  extra jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS block_timeline (
  chat_id text NOT NULL,
  workspace_id bigint NOT NULL,
  index int NOT NULL,
  block_type text NOT NULL,
  block_owner text NOT NULL DEFAULT '',
  file_key text NOT NULL DEFAULT '',
  src_path text NOT NULL DEFAULT '',
  is_running boolean NOT NULL DEFAULT false,
  content text NOT NULL DEFAULT '',
  content_index int,
  version text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, index)
);

CREATE TABLE IF NOT EXISTS versions (
  chat_id text NOT NULL,
  workspace_id bigint NOT NULL,
  version text NOT NULL,
  summary text NOT NULL DEFAULT '',
  cover_key text NOT NULL DEFAULT '',
  link text NOT NULL DEFAULT '',
  build_status text NOT NULL DEFAULT 'pending',
  consume_credits bigint,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, version)
);

CREATE TABLE IF NOT EXISTS version_stages (
  id bigserial PRIMARY KEY,
  chat_id text NOT NULL,
  workspace_id bigint NOT NULL,
  version text NOT NULL,
  stage text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  detail jsonb NOT NULL DEFAULT '{}',
  ts timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS file_snapshots (
  file_key text PRIMARY KEY,
  chat_id text NOT NULL,
  workspace_id bigint NOT NULL,
  idx int NOT NULL,
  hash8 text NOT NULL,
  name text NOT NULL,
  size bigint NOT NULL DEFAULT 0,
  mime text NOT NULL DEFAULT 'text/plain',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL,
  workspace_id bigint NOT NULL,
  chat_id text,
  round_id bigint,
  delta_quota bigint NOT NULL,
  reason text NOT NULL,
  ref_message_id bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS domains (
  id bigserial PRIMARY KEY,
  chat_id text NOT NULL,
  workspace_id bigint NOT NULL,
  host text UNIQUE NOT NULL,
  kind text NOT NULL DEFAULT 'custom',
  verified_at timestamptz
);

CREATE TABLE IF NOT EXISTS sandboxes (
  chat_id text PRIMARY KEY,
  workspace_id bigint NOT NULL,
  driver text NOT NULL,
  container_id text,
  status text NOT NULL DEFAULT 'creating',
  volume_path text NOT NULL DEFAULT '',
  last_active_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS model_configs (
  id bigserial PRIMARY KEY,
  alias text UNIQUE NOT NULL,
  provider text NOT NULL,
  base_url text NOT NULL,
  upstream_model text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  credit_price_quota bigint NOT NULL DEFAULT 1000,
  weight int NOT NULL DEFAULT 1,
  version int NOT NULL DEFAULT 1,
  updated_by bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_audit (
  id bigserial PRIMARY KEY,
  admin_id bigint NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  before jsonb,
  after jsonb,
  ip text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_id ON messages(chat_id, id);
CREATE INDEX IF NOT EXISTS idx_messages_round ON messages(round_id);
CREATE INDEX IF NOT EXISTS idx_tool_actions_message ON tool_actions(message_uuid);
CREATE INDEX IF NOT EXISTS idx_ledger_user_time ON ledger_entries(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chats_ws_updated ON chats(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_members_user ON workspace_members(user_id);

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE tool_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE block_timeline ENABLE ROW LEVEL SECURITY;
ALTER TABLE versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE version_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE sandboxes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON chats;
CREATE POLICY tenant_isolation ON chats USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS tenant_isolation ON messages;
CREATE POLICY tenant_isolation ON messages USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS tenant_isolation ON tool_actions;
CREATE POLICY tenant_isolation ON tool_actions USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS tenant_isolation ON block_timeline;
CREATE POLICY tenant_isolation ON block_timeline USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS tenant_isolation ON versions;
CREATE POLICY tenant_isolation ON versions USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS tenant_isolation ON version_stages;
CREATE POLICY tenant_isolation ON version_stages USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS tenant_isolation ON file_snapshots;
CREATE POLICY tenant_isolation ON file_snapshots USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS tenant_isolation ON ledger_entries;
CREATE POLICY tenant_isolation ON ledger_entries USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS tenant_isolation ON domains;
CREATE POLICY tenant_isolation ON domains USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS tenant_isolation ON sandboxes;
CREATE POLICY tenant_isolation ON sandboxes USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS self_or_tenant ON workspaces;
CREATE POLICY self_or_tenant ON workspaces USING (
  id = current_setting('app.current_workspace', true)::bigint
  OR owner_id = current_setting('app.current_user', true)::bigint
);
DROP POLICY IF EXISTS tenant_isolation ON workspace_members;
CREATE POLICY tenant_isolation ON workspace_members USING (workspace_id = current_setting('app.current_workspace', true)::bigint);
DROP POLICY IF EXISTS self_row ON users;
CREATE POLICY self_row ON users USING (id = current_setting('app.current_user', true)::bigint);
DROP POLICY IF EXISTS self_row ON wallets;
CREATE POLICY self_row ON wallets USING (user_id = current_setting('app.current_user', true)::bigint);

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT SELECT ON model_configs TO app_user;
REVOKE DELETE ON messages, ledger_entries, tool_actions, block_timeline, versions, version_stages FROM app_user;
REVOKE ALL ON admin_audit FROM app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
GRANT ALL ON ALL TABLES IN SCHEMA public TO app_admin;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_admin;