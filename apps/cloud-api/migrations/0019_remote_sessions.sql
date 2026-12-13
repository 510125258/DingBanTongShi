alter table dingbantongshi_tenants
  add column if not exists remote_ops_require_approval boolean not null default true;

create table if not exists dingbantongshi_remote_sessions (
  id text primary key,
  tenant_id text not null,
  robot_id text not null,
  requested_by text not null,
  approved_by text,
  status text not null,
  reason text not null default '',
  ttl_minutes integer not null default 30,
  created_at timestamptz not null,
  approved_at timestamptz,
  expires_at timestamptz,
  ended_at timestamptz
);

create index if not exists dingbantongshi_remote_sessions_tenant_idx
  on dingbantongshi_remote_sessions (tenant_id, created_at desc);
