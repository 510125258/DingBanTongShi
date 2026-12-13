create table if not exists dingbantongshi_instances (
  id text primary key,
  version text not null default '',
  role text not null default 'other',
  region text not null default 'default',
  started_at timestamptz,
  last_heartbeat_at timestamptz not null,
  metrics jsonb not null default '{}'::jsonb
);

create table if not exists dingbantongshi_instance_logs (
  id text primary key,
  instance_id text not null,
  level text not null,
  message text not null,
  at timestamptz not null,
  fields jsonb not null default '{}'::jsonb
);

create index if not exists dingbantongshi_instance_logs_at_idx
  on dingbantongshi_instance_logs (at desc);

create index if not exists dingbantongshi_instance_logs_instance_idx
  on dingbantongshi_instance_logs (instance_id, at desc);

create table if not exists dingbantongshi_capacity_samples (
  id text primary key,
  instance_id text not null,
  at timestamptz not null,
  metrics jsonb not null default '{}'::jsonb
);

create index if not exists dingbantongshi_capacity_samples_at_idx
  on dingbantongshi_capacity_samples (at desc);

create index if not exists dingbantongshi_capacity_samples_instance_idx
  on dingbantongshi_capacity_samples (instance_id, at desc);
