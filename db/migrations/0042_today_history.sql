-- Existing watches continue to use only the recent sample until the owner opts in.
alter table public.today_discovery_watches
  add column history_enabled boolean not null default false,
  add constraint today_discovery_history_consent check (not history_enabled or enabled_at is not null);
