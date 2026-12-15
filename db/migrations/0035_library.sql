-- Keep organization on the owning record. No copied content or inferred authors.
alter table public.notes
  add column library_revision integer not null default 0,
  add column library_pinned boolean not null default false,
  add column library_collections text[] not null default '{}',
  add column library_date date,
  add column library_archived_from text check (library_archived_from in ('approved', 'working'));

alter table public.knowledge_files
  add column library_revision integer not null default 0,
  add column library_pinned boolean not null default false,
  add column library_collections text[] not null default '{}',
  add column library_date date,
  add column library_archived boolean not null default false,
  add column created_by text check (created_by in ('user', 'agent'));

-- Keep the original scoring and owner checks. Archived files never occupy search slots.
create or replace function public.om_find_knowledge_files(p_user uuid, p_terms text[], p_career boolean)
returns table(id uuid, title text, sections jsonb)
language sql stable set search_path to '' as $$
  select k.id,k.title,k.sections
  from public.knowledge_files k
  cross join lateral (
    select count(*) filter (where strpos(lower(k.title), term)>0)*3
      + count(*) filter (where strpos(lower(k.sections::text),term)>0)
      + case when p_career and lower(k.title) ~ '(cv|curriculum.vitae|résumé|resume|履歴書|简历)' then 5 else 0 end as score
    from unnest(p_terms[1:24]) term where length(term) between 2 and 120
  ) relevance
  where k.user_id=p_user and not k.library_archived and relevance.score>0
  order by relevance.score desc,k.created_at desc,k.id limit 12;
$$;
