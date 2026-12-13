alter table dingbantongshi_queue_items
  add column if not exists compensation jsonb,
  add column if not exists compensation_item_id text,
  add column if not exists compensated_at timestamptz;
