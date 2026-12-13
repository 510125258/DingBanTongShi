alter table dingbantongshi_ldap_configs
  add column if not exists group_role_map jsonb not null default '{}'::jsonb;
