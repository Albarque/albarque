-- Interactive searches have a separate grant from scheduled research and API keys.
create table public.local_chat_web_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  revision uuid not null default gen_random_uuid()
);
alter table public.local_chat_web_access enable row level security;
revoke all on table public.local_chat_web_access from public, anon, authenticated;
grant all on table public.local_chat_web_access to service_role;
