create table if not exists dingbantongshi_plugin_listings (
  id text primary key,
  tenant_id text,
  plugin_id text not null,
  name text not null,
  version text not null,
  description text not null default '',
  manifest jsonb not null,
  files jsonb not null default '{}'::jsonb,
  package jsonb not null,
  descriptor_sha256 text not null,
  status text not null,
  submitted_by text not null,
  submitted_at timestamptz not null,
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text not null default '',
  revoked_at timestamptz,
  revoked_by text,
  revoke_reason text not null default ''
);

create index if not exists dingbantongshi_plugin_listings_status_idx
  on dingbantongshi_plugin_listings (status, submitted_at desc);

create table if not exists dingbantongshi_connector_listings (
  id text primary key,
  tenant_id text,
  kind text not null,
  connector_id text not null,
  name text not null,
  version text not null,
  description text not null default '',
  manifest jsonb not null,
  tags text[] not null default '{}',
  status text not null,
  submitted_by text not null,
  submitted_at timestamptz not null,
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text not null default '',
  revoked_at timestamptz,
  revoked_by text,
  revoke_reason text not null default ''
);

create index if not exists dingbantongshi_connector_listings_kind_status_idx
  on dingbantongshi_connector_listings (kind, status, submitted_at desc);

create table if not exists dingbantongshi_marketplace_revocations (
  id text primary key,
  kind text not null,
  target_id text not null,
  version text,
  listing_id text not null,
  reason text not null default '',
  revoked_at timestamptz not null,
  revoked_by text not null
);

create index if not exists dingbantongshi_marketplace_revocations_kind_idx
  on dingbantongshi_marketplace_revocations (kind, revoked_at desc);
