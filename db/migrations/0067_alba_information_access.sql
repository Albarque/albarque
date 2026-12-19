-- Optional local assistant controls. No grants or personal content are seeded.
create table public.alba_information_policy (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  controls jsonb not null default '{}' check (jsonb_typeof(controls) = 'object'),
  updated_at timestamptz not null default now()
);

-- Store identifiers, revisions and timing only. Resolve descriptions under live grants.
create table public.alba_follow_ups (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  occurrence text not null,
  purpose text not null,
  source_revision text not null,
  policy_revision uuid not null,
  due_at timestamptz not null,
  until_at timestamptz not null,
  snooze_until timestamptz,
  state text not null check (state in ('planned','ready','dismissed','done','retired')),
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default now(),
  primary key(user_id,id),
  unique(user_id,occurrence,purpose)
);
create index alba_follow_ups_due on public.alba_follow_ups(user_id,due_at) where state in ('planned','ready');

create table public.alba_activity (
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null,
  result text not null,
  recorded_at timestamptz not null default now(),
  primary key(user_id,purpose)
);

alter table public.alba_information_policy enable row level security;
alter table public.alba_follow_ups enable row level security;
alter table public.alba_activity enable row level security;
revoke all on public.alba_information_policy,public.alba_follow_ups,public.alba_activity from public,anon,authenticated;
grant all on public.alba_information_policy,public.alba_follow_ups,public.alba_activity to service_role;
