alter table dingbantongshi_licenses
  add column if not exists features text[] not null default '{}';
