-- The conversations a search finds, in one pass over the stored search text. Deciding it message by
-- message (om_conversation_message_matches) costs seconds in a large mailbox. Both follow the same rules.
create or replace function public.om_conversation_search_ids(p_user uuid, p_spec jsonb) returns setof uuid
language plpgsql stable security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_text text := lower(coalesce(p_spec->>'text',''));
  v_from text := lower(coalesce(p_spec->>'from',''));
  v_subject text := lower(coalesce(p_spec->>'subject',''));
  v_after timestamptz := (p_spec->>'after')::timestamptz;
  v_before timestamptz := (p_spec->>'before')::timestamptz;
  v_folder text := coalesce(p_spec->>'folder','');
  v_attachment boolean := coalesce((p_spec->>'hasAttachment')::boolean,false) or coalesce(p_spec->>'filename','')<>'' or coalesce(p_spec->>'fileType','all')<>'all';
begin
  return query
  with found as materialized (
    select m.id from public.email_messages m where v_text='' and m.user_id=p_user
    union
    select s.message_id from public.email_message_search s where v_text<>'' and s.user_id=p_user and strpos(s.body,v_text)>0
    union
    select a.message_id from public.email_attachments a where v_text<>'' and a.user_id=p_user and strpos(lower(a.filename),v_text)>0
    union
    select m.id from public.email_messages m
    where v_text<>'' and m.user_id=p_user and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(m.attachment_summaries)='array' then m.attachment_summaries else '[]'::jsonb end) a
      where strpos(lower(coalesce(a->>'filename','')),v_text)>0)
    union
    select m.id from public.email_messages m
    where v_text<>'' and m.user_id=p_user
      -- Normally no message lacks its search text. A case keeps the whole email from being read before that is known.
      and case when exists (select 1 from public.email_message_search s where s.message_id=m.id) then false
        else strpos(lower(concat_ws(' ',m.sender,m.normalized_from_email,m.subject,m.card_preview,m.text_body,m.html_body)),v_text)>0 end
  )
  select distinct cm.conversation_id
  from found
  join public.email_messages m on m.id=found.id
  join public.email_conversation_members cm on cm.user_id=m.user_id and cm.message_id=m.id
  where m.user_id=p_user and m.triage_disposition<>'system_hidden'
    and (v_from='' or strpos(lower(m.sender),v_from)>0 or strpos(lower(coalesce(m.normalized_from_email,'')),v_from)>0)
    and (v_subject='' or strpos(lower(m.subject),v_subject)>0)
    and (v_after is null or m.received_at>=v_after)
    and (v_before is null or m.received_at<v_before)
    and (not v_attachment
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(m.attachment_summaries)='array' then m.attachment_summaries else '[]'::jsonb end) a
        where public.om_conversation_attachment_matches(a->>'filename',a->>'contentType',p_spec))
      or exists (select 1 from public.email_attachments a where a.user_id=p_user and a.message_id=m.id
        and public.om_conversation_attachment_matches(a.filename,a.content_type,p_spec)))
    and (v_folder='' or exists (
      select 1 from public.email_account_folders f
      join public.email_provider_messages pm on pm.user_id=f.user_id and pm.account_id=f.account_id
      where f.user_id=p_user and f.id::text=v_folder and pm.message_id=m.id and not pm.removed
        and case when f.role='label' then coalesce(pm.flags ? f.provider_id,false) else pm.folder_id=f.id end));
end $$;
revoke all on function public.om_conversation_search_ids(uuid,jsonb) from public;
grant execute on function public.om_conversation_search_ids(uuid,jsonb) to service_role;

-- The mailbox queries below copied every conversation's newest email, body included, to count
-- or pick a few rows. Each now works from the columns it needs and returns the same results.

-- `muted` in the spec counts only muted conversations, as `snoozed` does for snoozed ones.
create or replace function public.om_conversation_inbox_counts(
  p_user uuid, p_workflows text[], p_categories text[], p_spec jsonb, p_accounts uuid[] default null,
  p_priority text default null, p_flag text default null, p_flagged boolean default false,
  p_include_outgoing boolean default true
) returns jsonb
language sql stable security definer
set search_path to 'public', 'pg_temp'
as $function$
  with filters as (
    select array(select token from unnest(p_categories) token where left(token,1)<>'!') included,
           array(select substr(token,2) from unnest(p_categories) token where left(token,1)='!' and token not in ('!', '!!')) excluded,
           coalesce('!'=any(p_categories),false) no_status_matches,
           coalesce((p_spec->>'muted')::boolean,false) muted_only,
           coalesce(p_spec,'{}'::jsonb)-'muted' spec
  ), head_ids as materialized (
    select distinct on (cm.conversation_id) m.id, cm.conversation_id
    from public.email_conversation_members cm
    join public.email_messages m on m.user_id=cm.user_id and m.id=cm.message_id
    where cm.user_id=p_user and m.triage_disposition<>'system_hidden'
    order by cm.conversation_id,
      case when m.triage_disposition in ('spam','trash') and not ('disposition'=any(m.triage_user_locked_fields)) then 2 else 1 end,
      m.received_at desc, m.id desc
  ), open_requests as materialized (
    select * from public.om_conversation_open_requests(p_user)
  ), category_matches as materialized (
    select cm.conversation_id,
           bool_or(l.slug=any(f.included) or l.id::text=any(f.included)) as included,
           bool_or(l.slug=any(f.excluded) or l.id::text=any(f.excluded)) as excluded
    from filters f
    join public.email_labels l on l.user_id=p_user and l.kind='custom'
    join public.email_message_labels ml on ml.user_id=p_user and ml.label_id=l.id and ml.assignment_state='applied'
    join public.email_conversation_members cm on cm.user_id=p_user and cm.message_id=ml.message_id
    join public.email_messages m on m.user_id=p_user and m.id=ml.message_id and m.triage_disposition<>'system_hidden'
    where l.slug=any(f.included) or l.id::text=any(f.included)
       or l.slug=any(f.excluded) or l.id::text=any(f.excluded)
    group by cm.conversation_id
  ), filtered as materialized (
    select h.opened_at is null as unread, h.user_pinned_at is not null as pinned,
      public.om_conversation_workflow_view(h.triage_disposition,h.triage_queue,h.triage_reason,h.triage_user_locked_fields,h.id,o.message_id) as workflow
    from head_ids hm
    join public.email_messages h on h.user_id=p_user and h.id=hm.id
    left join open_requests o on o.conversation_id=hm.conversation_id
    left join category_matches categories on categories.conversation_id=hm.conversation_id
    cross join filters f
    where not f.no_status_matches
      and public.om_email_snooze_visible(h.user_snoozed_until,f.spec)
      and (not f.muted_only or h.user_muted_at is not null)
      and (cardinality(f.included)=0 or categories.included)
      and not coalesce(categories.excluded,false)
      and (coalesce('!!'=any(p_categories),false) or cardinality(f.included)>0 or not exists (
        select 1 from public.email_message_labels ml
        join public.email_labels l on l.user_id=p_user and l.id=ml.label_id and l.kind='custom'
        where ml.user_id=p_user and ml.message_id=h.id and ml.assignment_state='applied' and not l.show_in_unfiltered_inbox
      ))
      and ((f.spec-'snoozed') in ('{}'::jsonb,'{"text":""}'::jsonb) or hm.conversation_id in (
        select id from public.om_conversation_search_ids(p_user,p_spec) id
      ))
      and (p_include_outgoing or h.direction='incoming')
      and (coalesce(cardinality(p_accounts),0)=0 or h.account_id=any(p_accounts))
      and (p_priority is null or h.triage_priority=p_priority)
      and (p_flag is null or p_flag=any(h.triage_flags))
      and (not p_flagged or h.user_flagged_at is not null)
  ), counts as (
    select v.name, count(f.workflow) total, count(f.workflow) filter (where f.unread) unread
    from unnest(array['suggestions','important','waiting','fyi','done','spam','trash']) v(name)
    left join filtered f on f.workflow=v.name
    group by v.name
  ), markers as (
    select coalesce(bool_or(pinned),false) has_pinned, coalesce(bool_or(not pinned),false) has_unpinned
    from filtered where coalesce(cardinality(p_workflows),0)=0 or workflow=any(p_workflows)
  )
  select jsonb_build_object(
    'counts',(select jsonb_object_agg(name,total) from counts),
    'unreadCounts',(select jsonb_object_agg(name,unread) from counts),
    'hasPinned',markers.has_pinned,
    'hasUnpinned',markers.has_unpinned)
  from markers
$function$;

create or replace function public.om_conversation_inbox_startup_page(
  p_user uuid, p_workflows text[], p_categories text[], p_limit integer
) returns jsonb
language sql stable security definer
set search_path to 'public', 'pg_temp'
as $function$
  select public.om_conversation_inbox_first_page(
    p_user, p_workflows, p_categories, '{"text":""}', '{"includeOutgoing":true,"sort":"newest"}', coalesce(p_limit, 21))
$function$;

create or replace function public.om_enqueue_due_email_conversations(p_limit integer default 100) returns integer
language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $function$
declare n integer;
begin
  with accounts as materialized (
    select id, user_id, automation_since from public.email_accounts where enabled and ai_enabled and status='connected'
  ), heads as materialized (
    select distinct on (cm.user_id, cm.conversation_id) m.id, cm.user_id, cm.conversation_id, cm.next_check_at
    from (select distinct user_id from accounts) owners
    join public.email_conversation_members cm on cm.user_id=owners.user_id
    join public.email_messages m on m.user_id=cm.user_id and m.id=cm.message_id
    where m.triage_disposition<>'system_hidden'
    order by cm.user_id, cm.conversation_id,
      case when m.triage_disposition in ('spam','trash') and not ('disposition'=any(m.triage_user_locked_fields)) then 2 else 1 end,
      m.received_at desc, m.id desc
  ), waiting as (
    select m.user_id, m.id, coalesce(
      h.next_check_at,
      (select f.due_at from public.email_follow_ups f
       join public.email_conversation_members cm on cm.user_id=f.user_id and cm.message_id=f.message_id
       where f.user_id=h.user_id and cm.conversation_id=h.conversation_id and f.state in ('waiting','reply_received')
       order by f.updated_at desc limit 1),
      case when m.triage_reason like 'Automatic conversation: waiting%' then m.triage_due_at end,
      m.received_at+interval '3 days'+case extract(isodow from m.received_at)::integer
        when 3 then interval '2 days' when 4 then interval '2 days' when 5 then interval '2 days'
        when 6 then interval '1 day' else interval '0 days' end
    ) as next_check_at
    from heads h
    join public.email_messages m on m.user_id=h.user_id and m.id=h.id
    join accounts a on a.user_id=m.user_id and a.id=m.account_id
    where (a.automation_since is null or m.received_at>=a.automation_since)
      and m.triage_disposition='inbox' and m.triage_queue='waiting'
      and m.matched_rule_id is null and m.matched_organization_rule_id is null
  )
  insert into public.email_triage_jobs(user_id,message_id,status,reason,run_after)
  select user_id, id, 'pending', 'automatic_conversation_due', clock_timestamp()
  from waiting where next_check_at<=clock_timestamp()
  order by next_check_at, id limit greatest(1,least(p_limit,100))
  on conflict do nothing;
  get diagnostics n=row_count;
  return n;
end
$function$;

create or replace function public.om_email_label_counts(p_user_id uuid, p_label_ids uuid[])
returns table(label_id uuid, inbox bigint, unread bigint, actionable_unread bigint, done bigint, suggested bigint,
  suggestions bigint, important bigint, waiting bigint, fyi bigint, spam bigint, trash bigint,
  unread_suggestions bigint, unread_important bigint, unread_waiting bigint, unread_fyi bigint,
  unread_done bigint, unread_spam bigint, unread_trash bigint)
language sql stable security definer
set search_path to 'public'
as $function$
  with labelled as materialized (
    select l.id as label_id, m.id as message_id, m.triage_disposition as disposition, m.triage_queue as queue,
      m.opened_at is null as unread,
      coalesce(ml.assignment_state = 'applied', false) as applied,
      coalesce(ml.assignment_state = 'suggested', false) as suggested,
      public.om_inbox_workflow_view(m.triage_disposition, m.triage_queue) as workflow
    from unnest(p_label_ids) as l(id)
    left join public.email_message_labels ml on ml.label_id = l.id and ml.user_id = p_user_id
    left join public.email_messages m on m.id = ml.message_id and m.user_id = p_user_id and coalesce(m.triage_disposition, 'inbox') <> 'system_hidden'
  )
  select
    label_id,
    count(*) filter (where applied and disposition = 'inbox'),
    count(*) filter (where applied and unread and message_id is not null),
    count(*) filter (where applied and unread and disposition = 'inbox' and queue in ('needs_reply', 'to_do', 'review')),
    count(*) filter (where applied and disposition = 'archived'),
    count(*) filter (where suggested and disposition in ('inbox', 'archived')),
    count(*) filter (where applied and workflow = 'suggestions'),
    count(*) filter (where applied and workflow = 'important'),
    count(*) filter (where applied and workflow = 'waiting'),
    count(*) filter (where applied and workflow = 'fyi'),
    count(*) filter (where applied and workflow = 'spam'),
    count(*) filter (where applied and workflow = 'trash'),
    count(*) filter (where applied and unread and workflow = 'suggestions'),
    count(*) filter (where applied and unread and workflow = 'important'),
    count(*) filter (where applied and unread and workflow = 'waiting'),
    count(*) filter (where applied and unread and workflow = 'fyi'),
    count(*) filter (where applied and unread and workflow = 'done'),
    count(*) filter (where applied and unread and workflow = 'spam'),
    count(*) filter (where applied and unread and workflow = 'trash')
  from labelled
  group by label_id
$function$;

-- Adds the `muted` option, so the Muted mailbox can use this page too, and `after`, the last row already
-- shown ({pinned, priority, at, id}), which returns the page below it. The markers always cover the whole list.
CREATE OR REPLACE FUNCTION public.om_conversation_inbox_first_page(p_user uuid, p_workflows text[], p_categories text[], p_spec jsonb, p_options jsonb, p_limit integer) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  with filters as (
    select array(select token from unnest(p_categories) token where left(token,1)<>'!') included,
           array(select substr(token,2) from unnest(p_categories) token where left(token,1)='!' and token not in ('!', '!!')) excluded,
           coalesce('!'=any(p_categories),false) no_status_matches
  ), head_ids as materialized (
    select distinct on (cm.conversation_id) m.id, cm.conversation_id, cm.next_check_at
    from public.email_conversation_members cm
    join public.email_messages m on m.user_id=cm.user_id and m.id=cm.message_id
    where cm.user_id=p_user and m.triage_disposition<>'system_hidden'
    order by cm.conversation_id,
      case when m.triage_disposition in ('spam','trash') and not ('disposition'=any(m.triage_user_locked_fields)) then 2 else 1 end,
      m.received_at desc, m.id desc
  ), open_requests as materialized (
    select * from public.om_conversation_open_requests(p_user)
  ), category_matches as materialized (
    select cm.conversation_id,
           bool_or(l.slug=any(f.included) or l.id::text=any(f.included)) as included,
           bool_or(l.slug=any(f.excluded) or l.id::text=any(f.excluded)) as excluded
    from filters f
    join public.email_labels l on l.user_id=p_user and l.kind='custom'
    join public.email_message_labels ml on ml.user_id=p_user and ml.label_id=l.id and ml.assignment_state='applied'
    join public.email_conversation_members cm on cm.user_id=p_user and cm.message_id=ml.message_id
    join public.email_messages m on m.user_id=p_user and m.id=ml.message_id and m.triage_disposition<>'system_hidden'
    where l.slug=any(f.included) or l.id::text=any(f.included)
       or l.slug=any(f.excluded) or l.id::text=any(f.excluded)
    group by cm.conversation_id
  ), scoped as materialized (
    select h.id, hm.conversation_id, hm.next_check_at,
      case when public.om_conversation_workflow_view(h.triage_disposition,h.triage_queue,h.triage_reason,h.triage_user_locked_fields,h.id,o.message_id)
        <>public.om_inbox_workflow_view(h.triage_disposition,h.triage_queue) then o.message_id end as open_request_id,
      h.user_pinned_at is not null as pinned,
      case when p_options->>'sort'='priority' then
        case h.triage_priority when 'high' then 0 when 'medium' then 1 else 2 end
      else 0 end as priority_rank,
      public.om_email_conversation_activity(h.received_at,h.triage_reason,h.triage_updated_at,h.user_woken_at,h.user_snoozed_until) as activity_at
    from head_ids hm
    join public.email_messages h on h.user_id=p_user and h.id=hm.id
    left join open_requests o on o.conversation_id=hm.conversation_id
    left join category_matches categories on categories.conversation_id=hm.conversation_id
    cross join filters f
    where not f.no_status_matches
      and public.om_email_snooze_visible(h.user_snoozed_until,p_spec)
      and (coalesce(cardinality(p_workflows),0)=0 or public.om_conversation_workflow_view(h.triage_disposition,h.triage_queue,h.triage_reason,h.triage_user_locked_fields,h.id,o.message_id)=any(p_workflows))
      and (cardinality(f.included)=0 or categories.included)
      and not coalesce(categories.excluded,false)
      and (coalesce('!!'=any(p_categories),false) or cardinality(f.included)>0 or not exists (
        select 1 from public.email_message_labels ml
        join public.email_labels l on l.user_id=p_user and l.id=ml.label_id and l.kind='custom'
        where ml.user_id=p_user and ml.message_id=h.id and ml.assignment_state='applied' and not l.show_in_unfiltered_inbox
      ))
      and ((coalesce(p_spec,'{}'::jsonb)-'snoozed') in ('{}'::jsonb,'{"text":""}'::jsonb) or hm.conversation_id in (
        select id from public.om_conversation_search_ids(p_user,p_spec) id
      ))
      and (coalesce((p_options->>'includeOutgoing')::boolean,false) or h.direction='incoming')
      and (not (p_options ? 'accountIds') or h.account_id in (select value::uuid from jsonb_array_elements_text(p_options->'accountIds')))
      and (not (p_options ? 'priority') or h.triage_priority=p_options->>'priority')
      and (not (p_options ? 'flag') or h.triage_flags @> array[p_options->>'flag'])
      and (not coalesce((p_options->>'flagged')::boolean,false) or h.user_flagged_at is not null)
      and (not coalesce((p_options->>'unread')::boolean,false) or h.opened_at is null)
      and (not coalesce((p_options->>'muted')::boolean,false) or h.user_muted_at is not null)
      and (not (p_options ? 'workQueue') or h.work_queue_status=p_options->>'workQueue')
  ), markers as (
    select coalesce(bool_or(pinned),false) has_pinned,
           coalesce(bool_or(not pinned),false) has_unpinned from scoped
  ), last_shown as materialized (
    select (c->>'pinned')::boolean as pinned,
      case when p_options->>'sort'='priority' then
        case c->>'priority' when 'high' then 0 when 'medium' then 1 else 2 end
      else 0 end as priority_rank,
      (c->>'at')::timestamptz as activity_at, (c->>'id')::uuid as id
    from (select p_options->'after' as c) cursor_value where c is not null
  ), page as materialized (
    select s.* from scoped s
    left join last_shown l on true
    where l.id is null
      or (not s.pinned,s.priority_rank)>(not l.pinned,l.priority_rank)
      or ((s.pinned,s.priority_rank)=(l.pinned,l.priority_rank) and (s.activity_at,s.id)<(l.activity_at,l.id))
    order by s.pinned desc,s.priority_rank,s.activity_at desc,s.id desc
    limit greatest(1,least(coalesce(p_limit,31),51))
  ), hydrated as (
    select page.*, to_jsonb(h)||jsonb_build_object(
      'conversation_activity_at',page.activity_at,
      'conversation_open_request_id',page.open_request_id,
      'conversation_next_check_at',case when h.triage_queue='waiting' and h.triage_disposition='inbox' then coalesce(
        page.next_check_at,
        (select f.due_at from public.email_follow_ups f
         join public.email_conversation_members cm on cm.user_id=f.user_id and cm.message_id=f.message_id
         where f.user_id=p_user and cm.conversation_id=page.conversation_id and f.state in ('waiting','reply_received')
         order by f.updated_at desc limit 1),
        case when h.triage_reason like 'Automatic conversation: waiting%' then h.triage_due_at end,
        h.received_at+interval '3 days'+case extract(isodow from h.received_at)::integer
          when 3 then interval '2 days' when 4 then interval '2 days' when 5 then interval '2 days'
          when 6 then interval '1 day' else interval '0 days' end
      ) end
    ) as row_value
    from page join public.email_messages h on h.user_id=p_user and h.id=page.id
  )
  select jsonb_build_object('hasPinned',markers.has_pinned,'hasUnpinned',markers.has_unpinned,
    'rows',coalesce((select jsonb_agg(row_value order by pinned desc,priority_rank,activity_at desc,id desc) from hydrated),'[]'::jsonb))
  from markers
$$;
