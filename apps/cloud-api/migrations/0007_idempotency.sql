alter table dingbantongshi_queue_items
  add column if not exists idempotency_key text;

create unique index if not exists fp_queue_items_idempotency_idx
  on dingbantongshi_queue_items (tenant_id, queue_id, idempotency_key)
  where idempotency_key is not null;

alter table dingbantongshi_artifacts
  add column if not exists idempotency_key text;

create unique index if not exists fp_artifacts_idempotency_idx
  on dingbantongshi_artifacts (tenant_id, device_id, idempotency_key)
  where idempotency_key is not null;
