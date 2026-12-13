alter table dingbantongshi_slo_configs
  add column if not exists alert_cooldown_ms bigint not null default 900000;

alter table dingbantongshi_slo_configs
  add column if not exists last_alert_at timestamptz;

alter table dingbantongshi_slo_configs
  add column if not exists last_alert_fingerprint text;

alter table dingbantongshi_slo_configs
  add column if not exists last_alert_status text;

alter table dingbantongshi_slo_configs
  add column if not exists last_alert_error text;
