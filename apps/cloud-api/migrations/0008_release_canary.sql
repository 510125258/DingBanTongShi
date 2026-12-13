alter table dingbantongshi_workflow_releases
  add column if not exists rollout_percent integer not null default 100;
