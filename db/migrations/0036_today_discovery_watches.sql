-- One bounded opt-in per owner. The worker claims by compare-and-swap on lease.
-- No schedule, provider grant or scan is created by migration.
create table public.today_discovery_watches (
  user_id uuid primary key references auth.users(id) on delete cascade,
  generation text not null,
  installations text,
  enabled_at timestamptz,
  sources jsonb not null check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) <= 8),
  locale text not null check (locale in ('en','ja','zh-CN')),
  lease text not null,
  due_at timestamptz,
  baseline jsonb not null default '[]',
  attempts jsonb not null default '[]',
  batch text,
  pending text,
  retry boolean not null default false,
  check ((enabled_at is null) = (due_at is null)),
  check ((pending is null) = (batch is null))
);
alter table public.today_discovery_watches enable row level security;
revoke all on public.today_discovery_watches from anon, authenticated;
grant select, insert, update on public.today_discovery_watches to service_role;
create index today_discovery_due on public.today_discovery_watches(due_at) where due_at is not null;
