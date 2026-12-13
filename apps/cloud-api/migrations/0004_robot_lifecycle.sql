alter table dingbantongshi_robots
  add column if not exists draining boolean not null default false;

alter table dingbantongshi_work_queues
  add column if not exists required_min_version text not null default '';
