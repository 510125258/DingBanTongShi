create table if not exists dingbantongshi_slo_configs (
  tenant_id text primary key references dingbantongshi_tenants(id) on delete cascade,
  success_rate_target double precision not null default 0.9,
  p95_duration_ms integer not null default 120000,
  max_queue_wait_ms integer not null default 60000,
  webhook_url text not null default '',
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'system'
);
