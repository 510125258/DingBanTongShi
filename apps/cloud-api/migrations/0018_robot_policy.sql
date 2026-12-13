alter table dingbantongshi_robots
  add column if not exists target_version text not null default '',
  add column if not exists max_concurrency integer not null default 1;
