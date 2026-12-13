alter table dingbantongshi_plugin_listings
  add column if not exists publisher_id text,
  add column if not exists price_cents integer not null default 0;

create table if not exists dingbantongshi_publishers (
  id text primary key,
  name text not null,
  email text not null,
  status text not null default 'active',
  revenue_share_percent integer not null default 70,
  payout_note text not null default '',
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create unique index if not exists dingbantongshi_publishers_email_idx
  on dingbantongshi_publishers (lower(email));

create table if not exists dingbantongshi_publisher_downloads (
  id text primary key,
  publisher_id text not null,
  listing_id text not null,
  plugin_id text not null,
  version text not null,
  price_cents integer not null default 0,
  publisher_amount_cents integer not null default 0,
  platform_amount_cents integer not null default 0,
  created_at timestamptz not null,
  settled_at timestamptz
);

create index if not exists dingbantongshi_publisher_downloads_publisher_idx
  on dingbantongshi_publisher_downloads (publisher_id, created_at desc);
