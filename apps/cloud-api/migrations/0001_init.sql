-- dingbantongshi:skip -- legacy UUID snapshot-era schema, superseded by 0002.
-- DingBanTongShi Cloud API schema (PostgreSQL 15+)
-- Tenant isolation is enforced in the API; RLS policies provide a second layer.

create extension if not exists pgcrypto;
create extension if not exists citext;

create table tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'active' check (status in ('active', 'suspended')),
  plan text not null default 'professional',
  seats integer not null default 5 check (seats > 0),
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants(id) on delete cascade,
  email citext not null unique,
  name text not null,
  role text not null check (role in ('platform_admin', 'owner', 'admin', 'member', 'consultant', 'viewer')),
  password_hash text not null,
  status text not null default 'invited' check (status in ('active', 'invited', 'disabled')),
  created_at timestamptz not null default now()
);

create table devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  name text not null,
  version text not null default 'unknown',
  status text not null default 'pending' check (status in ('pending', 'approved', 'blocked')),
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create table licenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  plan text not null,
  seats integer not null check (seats > 0),
  activation_code text not null unique,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  grace_days integer not null default 7 check (grace_days >= 0),
  status text not null default 'active' check (status in ('active', 'revoked')),
  revoked_at timestamptz
);

create table content_packages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants(id) on delete cascade,
  name text not null,
  type text not null check (type in ('template', 'action_pack', 'client', 'workflow')),
  version text not null,
  payload jsonb not null,
  signature text not null,
  sha256 text not null,
  published_at timestamptz not null default now(),
  unique (tenant_id, name, version)
);

create table execution_summaries (
  id text primary key,
  tenant_id uuid not null references tenants(id) on delete cascade,
  device_id uuid not null references devices(id) on delete cascade,
  task_id text not null,
  task_name text not null,
  status text not null check (status in ('success', 'failed', 'cancelled')),
  started_at timestamptz not null,
  duration_ms integer not null default 0 check (duration_ms >= 0),
  trigger text not null check (trigger in ('manual', 'schedule', 'recovery')),
  error_code text,
  uploaded_at timestamptz not null default now()
);

create table audit_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants(id) on delete set null,
  actor text not null,
  action text not null,
  target text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table leads (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email citext not null,
  company text not null default '',
  message text not null default '',
  source_page text not null default '',
  utm_source text not null default '',
  utm_medium text not null default '',
  utm_campaign text not null default '',
  created_at timestamptz not null default now()
);

create table download_events (
  id uuid primary key default gen_random_uuid(),
  version text not null,
  source_page text not null default '',
  source text not null default '',
  referrer text not null default '',
  utm_source text not null default '',
  utm_medium text not null default '',
  utm_campaign text not null default '',
  created_at timestamptz not null default now()
);

create index devices_tenant_idx on devices (tenant_id, status);
create index leads_created_idx on leads (created_at desc);
create index download_events_created_idx on download_events (created_at desc);
create index licenses_tenant_idx on licenses (tenant_id, status);
create index summaries_tenant_time_idx on execution_summaries (tenant_id, started_at desc);
create index summaries_device_time_idx on execution_summaries (device_id, started_at desc);
create index content_tenant_time_idx on content_packages (tenant_id, published_at desc);
create index audit_tenant_time_idx on audit_events (tenant_id, created_at desc);

alter table devices enable row level security;
alter table licenses enable row level security;
alter table content_packages enable row level security;
alter table execution_summaries enable row level security;
alter table audit_events enable row level security;

-- The API sets app.tenant_id for every tenant-scoped request.
create policy devices_tenant_isolation on devices for all
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
create policy licenses_tenant_isolation on licenses for all
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
create policy content_tenant_isolation on content_packages for all
  using (tenant_id is null or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id is null or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
create policy summaries_tenant_isolation on execution_summaries for all
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
create policy audit_tenant_isolation on audit_events for all
  using (tenant_id is null or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id is null or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
