-- Extensions: installed extension packages and the records they keep.
--
-- An extension never gets tables of its own. Every record it writes is a row
-- here, keyed by the extension's id, which the app sets (never the extension),
-- so export, delete and isolation are one "where extension_id = $1".
-- record_date mirrors the collection's date field so "today" and charts can be
-- filtered without reading every row.

create table if not exists public.extension_installs (
  user_id uuid not null,
  extension_id text not null,
  version text not null,
  schema_version integer not null,
  enabled boolean not null default true,
  pinned boolean not null default false,
  pin_order integer not null default 0,
  -- The permissions the user agreed to. An update that asks for more stops the
  -- extension's tools until the user agrees again.
  granted_permissions text[] not null default '{}',
  settings jsonb not null default '{}'::jsonb,
  installed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, extension_id)
);
alter table public.extension_installs enable row level security;

create table if not exists public.extension_records (
  id text primary key,
  user_id uuid not null,
  extension_id text not null,
  collection text not null,
  data jsonb not null,
  record_date date,
  source jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists extension_records_lookup
  on public.extension_records (user_id, extension_id, collection, record_date, created_at);
alter table public.extension_records enable row level security;
