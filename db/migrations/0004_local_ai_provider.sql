-- Your own AI provider (Phase 4f-ii). The desktop app has no hosted key
-- broker: the user enters a provider, model and API key in Settings. The
-- connection, model and routes use the existing llm_* tables; the key and
-- address are kept here, encrypted with the app's master key.

create table public.local_ai_credentials (
    connection_id uuid primary key references public.llm_connections(id) on delete cascade,
    encrypted_config text not null,
    updated_at timestamp with time zone default now() not null
);

alter table public.local_ai_credentials enable row level security;
revoke all on table public.local_ai_credentials from public, anon, authenticated;
grant all on table public.local_ai_credentials to service_role;
