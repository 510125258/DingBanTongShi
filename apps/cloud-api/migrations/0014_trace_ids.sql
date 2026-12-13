alter table dingbantongshi_execution_summaries
  add column if not exists trace_id text;

alter table dingbantongshi_queue_items
  add column if not exists trace_id text;

create index if not exists dingbantongshi_execution_summaries_trace_idx
  on dingbantongshi_execution_summaries (trace_id);

create index if not exists dingbantongshi_queue_items_trace_idx
  on dingbantongshi_queue_items (trace_id);
