-- Google Photos, for adding photos to extensions such as Diary. Albarque only
-- uses the Photos Picker: the user picks photos in Google Photos, and Albarque
-- copies the picked ones into extension-media. It cannot list or read the rest
-- of the library. Tokens are encrypted like the calendar connector's.
create table if not exists public.photo_connectors (
  user_id uuid not null,
  provider text not null default 'google' check (provider = 'google'),
  encrypted_oauth_refresh_token text not null,
  encrypted_oauth_access_token text,
  oauth_access_token_expires_at timestamptz,
  oauth_granted_email text not null,
  oauth_scopes text not null,
  status text not null default 'configured' check (status in ('configured', 'needs_reauth')),
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider)
);
alter table public.photo_connectors enable row level security;
