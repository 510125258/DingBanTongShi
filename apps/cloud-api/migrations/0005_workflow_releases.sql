create table if not exists dingbantongshi_workflow_releases (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  workflow_id text not null,
  workflow_name text not null default '',
  environment text not null,
  version integer not null,
  status text not null default 'pending',
  payload jsonb not null default '{}',
  checksum text not null default '',
  notes text not null default '',
  requested_by text not null,
  requested_at timestamptz not null,
  approved_by text,
  approved_at timestamptz,
  rejected_by text,
  rejected_at timestamptz,
  deployed_by text,
  deployed_at timestamptz,
  rollback_of text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dingbantongshi_workflow_releases_lookup
  on dingbantongshi_workflow_releases (tenant_id, workflow_id, environment, version);
