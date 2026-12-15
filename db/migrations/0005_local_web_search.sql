-- Web search for the desktop app (Phase 4f-iii). Search normally uses the AI
-- provider's built-in web search. A user whose provider has none can add a
-- Brave Search or Tavily key instead; it is kept here, encrypted with the
-- app's master key. There is at most one row.

create table public.local_web_search_credentials (
    id boolean primary key default true check (id),
    provider text not null check (provider in ('brave', 'tavily')),
    encrypted_key text not null,
    updated_at timestamp with time zone default now() not null
);

alter table public.local_web_search_credentials enable row level security;
revoke all on table public.local_web_search_credentials from public, anon, authenticated;
grant all on table public.local_web_search_credentials to service_role;
