-- A proposal's review version includes changes to its pending Knowledge.
create function public.om_touch_knowledge_review() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  old_batch uuid;
  old_owner uuid;
  new_batch uuid;
  new_owner uuid;
begin
  if tg_op = 'UPDATE' and (to_jsonb(old) - 'updated_at') = (to_jsonb(new) - 'updated_at') then
    return null;
  end if;
  if tg_op <> 'INSERT' and old.status = 'suggested' then
    old_batch := old.proposal_batch_id;
    old_owner := old.user_id;
  end if;
  if tg_op <> 'DELETE' and new.status = 'suggested' then
    new_batch := new.proposal_batch_id;
    new_owner := new.user_id;
  end if;
  update public.workspace_proposal_batches
     set updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
   where status in ('pending', 'partially_approved')
     and ((id = old_batch and user_id = old_owner) or (id = new_batch and user_id = new_owner));
  return null;
end;
$$;
revoke all on function public.om_touch_knowledge_review() from public;

create trigger knowledge_review_changed
after insert or update or delete on public.canonical_memory_entries
for each row execute function public.om_touch_knowledge_review();

create function public.om_approve_knowledge_review(
  p_user_id uuid, p_id uuid, p_expected timestamptz, p_entries jsonb
) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  batch public.workspace_proposal_batches;
  current_entries jsonb;
  expected_entries jsonb;
  entry jsonb;
begin
  -- The same owner lock used by reconciliation and all memory writes also
  -- guards membership, including rows linked after a proposal was opened.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 141200));
  select * into batch from public.workspace_proposal_batches
    where id = p_id and user_id = p_user_id for update;
  if not found or batch.status not in ('pending', 'partially_approved')
     or batch.updated_at is distinct from p_expected then
    raise exception 'MEMORY_STALE_REVIEW';
  end if;

  select jsonb_agg(jsonb_build_object('id', id, 'revision', revision) order by id::text)
    into current_entries from public.canonical_memory_entries
    where user_id = p_user_id and proposal_batch_id = p_id and status = 'suggested';
  select jsonb_agg(value order by value->>'id') into expected_entries
    from jsonb_array_elements(p_entries);
  if current_entries is null or current_entries is distinct from expected_entries then
    raise exception 'MEMORY_STALE_REVIEW';
  end if;

  -- Proposal summaries do not show the saved memories a suggestion would
  -- replace. Preserve their dedicated review, which shows those targets.
  if exists (
    select 1 from public.canonical_memory_entries
    where user_id = p_user_id and proposal_batch_id = p_id and status = 'suggested'
      and jsonb_array_length(coalesce(reconciliation->'targets', '[]')) > 0
  ) then
    raise exception 'MEMORY_TARGET_REVIEW_REQUIRED';
  end if;

  -- Reuse the canonical conflict check. Any failure rolls back the set.
  for entry in select value from jsonb_array_elements(current_entries) loop
    perform public.om_approve_memory_reconciliation(
      p_user_id, (entry->>'id')::uuid, (entry->>'revision')::integer);
  end loop;
end;
$$;
revoke all on function public.om_approve_knowledge_review(uuid, uuid, timestamptz, jsonb) from public;
grant execute on function public.om_approve_knowledge_review(uuid, uuid, timestamptz, jsonb) to service_role;
