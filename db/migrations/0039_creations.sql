-- Editable originals and their immutable editions are service-only. Photos stay in the owning extension.
create table public.knowledge_creations (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_by text not null check (created_by in ('user','agent')),
  sources jsonb not null check (jsonb_array_length(sources) between 1 and 12),
  document jsonb not null,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  library_revision integer not null default 0,
  library_pinned boolean not null default false,
  library_collections text[] not null default '{}',
  library_date date,
  library_archived boolean not null default false,
  unique(user_id,id)
);
create index knowledge_creations_owner on public.knowledge_creations(user_id,created_at desc);

create table public.knowledge_creation_versions (
  user_id uuid not null,
  creation_id uuid not null,
  revision integer not null,
  document jsonb not null,
  saved_at timestamptz not null default now(),
  exported_at timestamptz,
  primary key(user_id,creation_id,revision),
  foreign key(user_id,creation_id) references public.knowledge_creations(user_id,id) on delete cascade
);

alter table public.knowledge_creations enable row level security;
alter table public.knowledge_creation_versions enable row level security;
revoke all on public.knowledge_creations, public.knowledge_creation_versions from public, anon, authenticated, service_role;
grant select, insert, update on public.knowledge_creations to service_role;
grant select, insert, update(exported_at) on public.knowledge_creation_versions to service_role;

create function public.om_record_creation_version() returns trigger language plpgsql set search_path = '' as $$
begin
  insert into public.knowledge_creation_versions(user_id,creation_id,revision,document)
    values(new.user_id,new.id,new.revision,new.document);
  return new;
end $$;
create trigger record_creation_version after insert or update of document on public.knowledge_creations
  for each row execute function public.om_record_creation_version();
