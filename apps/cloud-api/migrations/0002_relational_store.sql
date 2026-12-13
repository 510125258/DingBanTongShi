-- DingBanTongShi relational cloud store (PostgreSQL 15+).
-- IDs in DingBanTongShi are stable text slugs (tenant-yunfan, user-yunfan-owner),
-- not UUIDs, so every key and reference is text.
--
-- The API connects as the table owner and enforces tenant isolation in code.
-- These policies are the second layer for restricted reporting/BI roles.

create extension if not exists citext;

create table if not exists dingbantongshi_tenants (
  id text primary key,
  name text not null,
  status text not null default 'active',
  plan text not null default 'professional',
  seats integer not null default 5,
  created_at timestamptz not null default now()
);

create table if not exists dingbantongshi_users (
  id text primary key,
  tenant_id text references dingbantongshi_tenants(id) on delete cascade,
  email citext not null unique,
  name text not null,
  role text not null,
  department text,
  custom_role_id text,
  password_hash text not null,
  totp_secret text,
  totp_pending_secret text,
  totp_recovery_codes text[],
  status text not null default 'invited',
  created_at timestamptz not null default now()
);

create table if not exists dingbantongshi_devices (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  user_id text references dingbantongshi_users(id) on delete set null,
  name text not null,
  version text not null default 'unknown',
  status text not null default 'pending',
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists dingbantongshi_licenses (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  plan text not null,
  seats integer not null,
  activation_code text not null unique,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  grace_days integer not null default 7,
  status text not null default 'active',
  revoked_at timestamptz
);

create table if not exists dingbantongshi_content_packages (
  id text primary key,
  tenant_id text references dingbantongshi_tenants(id) on delete cascade,
  name text not null,
  type text not null,
  version text not null,
  payload jsonb not null,
  signature text not null,
  sha256 text not null,
  published_at timestamptz not null default now()
);

create table if not exists dingbantongshi_execution_summaries (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  device_id text not null references dingbantongshi_devices(id) on delete cascade,
  task_id text not null,
  task_name text not null,
  status text not null,
  started_at timestamptz not null,
  duration_ms integer not null default 0,
  trigger text not null,
  error_code text,
  uploaded_at timestamptz not null default now()
);

create table if not exists dingbantongshi_audit_events (
  id text primary key,
  tenant_id text references dingbantongshi_tenants(id) on delete set null,
  actor text not null,
  action text not null,
  target text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists dingbantongshi_cloud_events (
  id bigint primary key,
  tenant_id text references dingbantongshi_tenants(id) on delete set null,
  type text not null,
  created_at timestamptz not null default now(),
  data jsonb not null default '{}'::jsonb
);

create table if not exists dingbantongshi_leads (
  id text primary key,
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

create table if not exists dingbantongshi_download_events (
  id text primary key,
  version text not null,
  source_page text not null default '',
  source text not null default '',
  referrer text not null default '',
  utm_source text not null default '',
  utm_medium text not null default '',
  utm_campaign text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists dingbantongshi_client_sessions (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  device_id text not null references dingbantongshi_devices(id) on delete cascade,
  version text not null default 'unknown',
  started_at timestamptz not null
);

create table if not exists dingbantongshi_crash_reports (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  device_id text not null references dingbantongshi_devices(id) on delete cascade,
  version text not null default 'unknown',
  source text not null default '',
  occurred_at timestamptz not null,
  error_code text,
  received_at timestamptz not null default now()
);

create table if not exists dingbantongshi_drafts (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  name text not null,
  version integer not null default 1,
  updated_at timestamptz not null,
  updated_by text not null,
  payload jsonb not null
);

create table if not exists dingbantongshi_robot_groups (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists dingbantongshi_robots (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  name text not null,
  device_id text references dingbantongshi_devices(id) on delete set null,
  group_id text references dingbantongshi_robot_groups(id) on delete set null,
  status text not null default 'offline',
  version text not null default 'unknown',
  capabilities text[] not null default '{}',
  last_heartbeat_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists dingbantongshi_work_queues (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  name text not null,
  description text not null default '',
  robot_group_id text references dingbantongshi_robot_groups(id) on delete set null,
  required_capabilities text[] not null default '{}',
  status text not null default 'active',
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists dingbantongshi_queue_items (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  queue_id text not null references dingbantongshi_work_queues(id) on delete cascade,
  status text not null default 'pending',
  priority integer not null default 0,
  payload jsonb not null default '{}'::jsonb,
  reference text,
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  robot_id text references dingbantongshi_robots(id) on delete set null,
  lease_expires_at timestamptz,
  last_error text,
  result jsonb,
  created_by text not null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null
);

create table if not exists dingbantongshi_role_policies (
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  role text not null,
  permissions text[] not null default '{}',
  updated_at timestamptz not null,
  updated_by text not null,
  primary key (tenant_id, role)
);

create table if not exists dingbantongshi_custom_roles (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  name text not null,
  description text,
  permissions text[] not null default '{}',
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists dingbantongshi_user_permission_overrides (
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  user_id text not null references dingbantongshi_users(id) on delete cascade,
  allow text[] not null default '{}',
  deny text[] not null default '{}',
  updated_at timestamptz not null,
  updated_by text not null,
  primary key (tenant_id, user_id)
);

create table if not exists dingbantongshi_shared_elements (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  name text not null,
  kind text not null,
  description text not null default '',
  strategies text[] not null default '{}',
  screenshot text,
  created_by text not null,
  created_at timestamptz not null,
  updated_by text not null,
  updated_at timestamptz not null
);

create table if not exists dingbantongshi_sso_configs (
  tenant_id text primary key references dingbantongshi_tenants(id) on delete cascade,
  enabled boolean not null default false,
  issuer text not null default '',
  client_id text not null default '',
  client_secret text not null default '',
  authorization_endpoint text not null default '',
  token_endpoint text not null default '',
  userinfo_endpoint text not null default '',
  scopes text not null default '',
  allowed_domains text[] not null default '{}',
  default_role text not null default 'member',
  auto_create_users boolean not null default false,
  updated_at timestamptz not null,
  updated_by text not null
);

create table if not exists dingbantongshi_scim_configs (
  tenant_id text primary key references dingbantongshi_tenants(id) on delete cascade,
  token_hash text not null,
  created_at timestamptz not null,
  created_by text not null
);

create index if not exists fp_devices_tenant_idx on dingbantongshi_devices (tenant_id, status);
create index if not exists fp_licenses_tenant_idx on dingbantongshi_licenses (tenant_id, status);
create index if not exists fp_summaries_tenant_time_idx on dingbantongshi_execution_summaries (tenant_id, started_at desc);
create index if not exists fp_summaries_device_time_idx on dingbantongshi_execution_summaries (device_id, started_at desc);
create index if not exists fp_content_tenant_time_idx on dingbantongshi_content_packages (tenant_id, published_at desc);
create index if not exists fp_audit_tenant_time_idx on dingbantongshi_audit_events (tenant_id, created_at desc);
create index if not exists fp_audit_time_idx on dingbantongshi_audit_events (created_at desc);
create index if not exists fp_events_time_idx on dingbantongshi_cloud_events (created_at desc);
create index if not exists fp_leads_created_idx on dingbantongshi_leads (created_at desc);
create index if not exists fp_download_created_idx on dingbantongshi_download_events (created_at desc);
create index if not exists fp_drafts_tenant_idx on dingbantongshi_drafts (tenant_id, updated_at desc);
create index if not exists fp_queue_items_tenant_idx on dingbantongshi_queue_items (tenant_id, status, priority desc);
create index if not exists fp_queue_items_queue_idx on dingbantongshi_queue_items (queue_id, status);
create index if not exists fp_robots_tenant_idx on dingbantongshi_robots (tenant_id, status);
create index if not exists fp_sessions_tenant_idx on dingbantongshi_client_sessions (tenant_id, started_at desc);
create index if not exists fp_crashes_tenant_idx on dingbantongshi_crash_reports (tenant_id, received_at desc);
create index if not exists fp_elements_tenant_idx on dingbantongshi_shared_elements (tenant_id, updated_at desc);

alter table dingbantongshi_tenants enable row level security;
alter table dingbantongshi_users enable row level security;
alter table dingbantongshi_devices enable row level security;
alter table dingbantongshi_licenses enable row level security;
alter table dingbantongshi_content_packages enable row level security;
alter table dingbantongshi_execution_summaries enable row level security;
alter table dingbantongshi_audit_events enable row level security;
alter table dingbantongshi_cloud_events enable row level security;
alter table dingbantongshi_client_sessions enable row level security;
alter table dingbantongshi_crash_reports enable row level security;
alter table dingbantongshi_drafts enable row level security;
alter table dingbantongshi_robot_groups enable row level security;
alter table dingbantongshi_robots enable row level security;
alter table dingbantongshi_work_queues enable row level security;
alter table dingbantongshi_queue_items enable row level security;
alter table dingbantongshi_role_policies enable row level security;
alter table dingbantongshi_custom_roles enable row level security;
alter table dingbantongshi_user_permission_overrides enable row level security;
alter table dingbantongshi_shared_elements enable row level security;
alter table dingbantongshi_sso_configs enable row level security;
alter table dingbantongshi_scim_configs enable row level security;

create or replace function dingbantongshi_current_tenant() returns text
language sql stable as $$
  select nullif(current_setting('app.tenant_id', true), '')
$$;

drop policy if exists fp_tenants_isolation on dingbantongshi_tenants;
create policy fp_tenants_isolation on dingbantongshi_tenants for all
  using (id = dingbantongshi_current_tenant())
  with check (id = dingbantongshi_current_tenant());

drop policy if exists fp_users_isolation on dingbantongshi_users;
create policy fp_users_isolation on dingbantongshi_users for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_devices_isolation on dingbantongshi_devices;
create policy fp_devices_isolation on dingbantongshi_devices for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_licenses_isolation on dingbantongshi_licenses;
create policy fp_licenses_isolation on dingbantongshi_licenses for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_content_isolation on dingbantongshi_content_packages;
create policy fp_content_isolation on dingbantongshi_content_packages for all
  using (tenant_id is null or tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id is null or tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_summaries_isolation on dingbantongshi_execution_summaries;
create policy fp_summaries_isolation on dingbantongshi_execution_summaries for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_audit_isolation on dingbantongshi_audit_events;
create policy fp_audit_isolation on dingbantongshi_audit_events for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_events_isolation on dingbantongshi_cloud_events;
create policy fp_events_isolation on dingbantongshi_cloud_events for all
  using (tenant_id is null or tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id is null or tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_sessions_isolation on dingbantongshi_client_sessions;
create policy fp_sessions_isolation on dingbantongshi_client_sessions for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_crashes_isolation on dingbantongshi_crash_reports;
create policy fp_crashes_isolation on dingbantongshi_crash_reports for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_drafts_isolation on dingbantongshi_drafts;
create policy fp_drafts_isolation on dingbantongshi_drafts for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_robot_groups_isolation on dingbantongshi_robot_groups;
create policy fp_robot_groups_isolation on dingbantongshi_robot_groups for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_robots_isolation on dingbantongshi_robots;
create policy fp_robots_isolation on dingbantongshi_robots for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_queues_isolation on dingbantongshi_work_queues;
create policy fp_queues_isolation on dingbantongshi_work_queues for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_queue_items_isolation on dingbantongshi_queue_items;
create policy fp_queue_items_isolation on dingbantongshi_queue_items for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_role_policies_isolation on dingbantongshi_role_policies;
create policy fp_role_policies_isolation on dingbantongshi_role_policies for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_custom_roles_isolation on dingbantongshi_custom_roles;
create policy fp_custom_roles_isolation on dingbantongshi_custom_roles for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_overrides_isolation on dingbantongshi_user_permission_overrides;
create policy fp_overrides_isolation on dingbantongshi_user_permission_overrides for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_elements_isolation on dingbantongshi_shared_elements;
create policy fp_elements_isolation on dingbantongshi_shared_elements for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_sso_isolation on dingbantongshi_sso_configs;
create policy fp_sso_isolation on dingbantongshi_sso_configs for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());

drop policy if exists fp_scim_isolation on dingbantongshi_scim_configs;
create policy fp_scim_isolation on dingbantongshi_scim_configs for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());
