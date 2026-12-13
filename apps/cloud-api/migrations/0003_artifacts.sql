-- Run evidence artifacts (failure screenshots, diagnostics).
create table if not exists dingbantongshi_artifacts (
  id text primary key,
  tenant_id text not null references dingbantongshi_tenants(id) on delete cascade,
  device_id text not null references dingbantongshi_devices(id) on delete cascade,
  summary_id text,
  kind text not null check (kind in ('screenshot', 'diagnostic', 'other')),
  filename text not null,
  content_type text not null,
  size integer not null check (size > 0),
  sha256 text not null,
  storage_key text not null unique,
  created_at timestamptz not null
);

create index if not exists fp_artifacts_tenant_idx
  on dingbantongshi_artifacts (tenant_id, created_at desc);
create index if not exists fp_artifacts_summary_idx
  on dingbantongshi_artifacts (tenant_id, summary_id);

alter table dingbantongshi_artifacts enable row level security;

drop policy if exists fp_artifacts_isolation on dingbantongshi_artifacts;
create policy fp_artifacts_isolation on dingbantongshi_artifacts for all
  using (tenant_id = dingbantongshi_current_tenant())
  with check (tenant_id = dingbantongshi_current_tenant());
