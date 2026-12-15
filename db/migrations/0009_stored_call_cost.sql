-- Each model call is priced once, when its activity row is written, so the
-- usage page and task spend read one stored figure. cost_source says what
-- priced it: local (free, on this computer), luna, catalog, mixed, unpriced,
-- or none (no request reached a model). A null cost_source marks a row from
-- before this column, which the usage page still prices from the catalog.
alter table public.llm_request_activity
  add column if not exists cost_nano_usd bigint,
  add column if not exists cost_source text;
alter table public.llm_request_activity
  add constraint llm_request_activity_cost_source_check
  check (cost_source is null or cost_source in ('local', 'luna', 'catalog', 'mixed', 'unpriced', 'none'));
alter table public.llm_request_activity
  add constraint llm_request_activity_cost_nano_usd_check check (cost_nano_usd is null or cost_nano_usd >= 0);
