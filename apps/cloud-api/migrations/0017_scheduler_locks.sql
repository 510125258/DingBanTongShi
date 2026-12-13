create table if not exists dingbantongshi_scheduler_locks (
  id text primary key,
  tenant_id text not null,
  lock_key text not null,
  owner_id text not null,
  acquired_at timestamptz not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null
);

create unique index if not exists dingbantongshi_scheduler_locks_tenant_key_idx
  on dingbantongshi_scheduler_locks (tenant_id, lock_key);
