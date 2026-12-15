-- No new worker or model grant. Existing watches stay change-only until the owner opts in.
alter table public.today_discovery_watches
  -- Rotate settings edits without detaching notes that still follow the same source grant.
  add column settings_generation text,
  add column revisits_enabled boolean not null default false,
  add column revisit text,
  add constraint today_discovery_revisit_consent check (
    revisit is null or (revisits_enabled and enabled_at is not null)
  );
