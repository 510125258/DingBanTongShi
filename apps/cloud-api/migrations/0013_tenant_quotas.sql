alter table dingbantongshi_tenants
  add column if not exists monthly_run_quota integer not null default 0,
  add column if not exists api_rate_limit_per_minute integer not null default 600,
  add column if not exists storage_quota_mb integer not null default 0;
