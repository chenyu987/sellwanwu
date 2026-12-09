-- =====================================================================
-- 008 给 AI（MCP 接口 sellwanwu-mcp）用的口令
-- 只存口令的 sha256，不存口令本身；口令在用户本地 .env 的 SELLWANWU_MCP_TOKEN。
-- 表只给后台（service_role）读写，网页和 anon 都看不到。
-- 换口令：insert 新的 hash，再 update 旧的 revoked_at = now()。
-- =====================================================================

create table mcp_tokens (
  token_hash   text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  label        text not null,              -- 如 "Lucas 的 Claude"
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
alter table mcp_tokens enable row level security;
-- 不建 policy：只有 service_role 能用
