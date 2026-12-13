create table if not exists dingbantongshi_ldap_configs (
  tenant_id text primary key references dingbantongshi_tenants(id) on delete cascade,
  enabled boolean not null default false,
  url text not null default '',
  start_tls boolean not null default false,
  base_dn text not null default '',
  bind_dn text not null default '',
  bind_password_ciphertext text not null default '',
  user_filter text not null default '(mail={{email}})',
  email_attribute text not null default 'mail',
  name_attribute text not null default 'displayName',
  group_attribute text not null default 'memberOf',
  allowed_domains text[] not null default '{}',
  default_role text not null default 'member',
  auto_create_users boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);
