alter table dingbantongshi_tenants
  add column if not exists artifact_retention_days integer not null default 30;

alter table dingbantongshi_artifacts
  add column if not exists redaction text not null default 'none';

alter table dingbantongshi_artifacts
  add column if not exists redacted_at timestamptz;

alter table dingbantongshi_artifacts
  add column if not exists redacted_by text;

create index if not exists fp_artifacts_redaction_idx
  on dingbantongshi_artifacts (tenant_id, redaction, created_at desc);
