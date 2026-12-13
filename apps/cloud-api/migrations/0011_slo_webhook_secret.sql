alter table dingbantongshi_slo_configs
  add column if not exists webhook_secret_ciphertext text;
