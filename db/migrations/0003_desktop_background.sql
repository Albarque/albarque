-- Background work on a desktop that is not always running (Phase 4e).
--
-- 1. Scheduled sends. The hosted queue cancelled, silently, any send more than
--    15 minutes overdue, which only happened when the always-on worker had
--    failed. On a desktop it happens whenever the app was closed at the send
--    time. A send up to two hours late now goes out; an older one is held for
--    the user to send or keep as a draft, since a message written for 9am may
--    be wrong at 9pm.
-- 2. Notifications. Updates can be delivered to the desktop app itself, as an
--    operating-system notification, instead of web push.

alter table public.email_send_queue drop constraint email_send_queue_state_check;
alter table public.email_send_queue add constraint email_send_queue_state_check
  check (state = any (array['pending', 'claimed', 'completed', 'cancelled', 'failed', 'unknown', 'held']));

create or replace function public.om_claim_queued_email_send(p_id uuid) returns setof public.email_send_queue
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare q public.email_send_queue; d public.email_drafts;
begin
  select * into q from public.email_send_queue where id=p_id;
  if not found then return; end if;
  -- Same lock order as enqueue and draft edits: draft, then intent.
  select * into d from public.email_drafts where id=q.draft_id and user_id=q.user_id for update;
  select * into q from public.email_send_queue where id=p_id for update skip locked;
  if not found or q.state<>'pending' or q.send_at>clock_timestamp() then return; end if;
  if q.send_at<clock_timestamp()-interval '2 hours' then
    update public.email_send_queue set state='held' where id=q.id;
    return;
  end if;
  if d.id is null or d.updated_at<>q.expected_updated_at or d.state::text not in ('draft','failed','bounced','complained') then
    update public.email_send_queue set state='cancelled',completed_at=clock_timestamp() where id=q.id;
    return;
  end if;
  -- Serialize separate approved messages from the same mailbox. A competing
  -- job stays pending rather than failing against the transport account lease.
  perform pg_advisory_xact_lock(hashtextextended(coalesce(d.account_id::text,'legacy:'||d.user_id::text),0));
  if exists(select 1 from public.email_send_queue other join public.email_drafts source on source.id=other.draft_id
    where other.state='claimed' and other.id<>q.id and other.user_id=q.user_id and source.account_id is not distinct from d.account_id) then return; end if;
  update public.email_send_queue set state='claimed',claimed_at=clock_timestamp() where id=q.id returning * into q;
  return next q;
end $$;

-- A held send can be cancelled (kept as a draft) at any time.
create or replace function public.om_cancel_email_send(p_user_id uuid, p_id uuid) returns public.email_send_queue
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare q public.email_send_queue;
begin
  select * into q from public.email_send_queue where id=p_id and user_id=p_user_id for update;
  if not found then raise exception 'Send intent not found'; end if;
  if q.state='cancelled' then return q; end if;
  if not (q.state='held' or (q.state='pending' and clock_timestamp()<q.send_at)) then raise exception 'Cancellation window closed'; end if;
  update public.email_send_queue set state='cancelled',completed_at=clock_timestamp() where id=q.id returning * into q;
  return q;
end $$;

-- The user chose to send a held message now. It goes back in the queue as due
-- immediately; the claim still checks that the draft was not edited since.
create or replace function public.om_release_held_email_send(p_user_id uuid, p_id uuid) returns public.email_send_queue
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare q public.email_send_queue; t timestamptz:=clock_timestamp();
begin
  select * into q from public.email_send_queue where id=p_id and user_id=p_user_id for update;
  if not found then raise exception 'Send intent not found'; end if;
  if q.state<>'held' then raise exception 'Send is not held'; end if;
  update public.email_send_queue set state='pending',send_at=t,undo_until=t where id=q.id returning * into q;
  return q;
end $$;

-- Enqueueing the same draft again retires its held send.
create or replace function public.om_enqueue_email_send(p_user_id uuid, p_draft_id uuid, p_expected timestamp with time zone DEFAULT NULL::timestamp with time zone, p_send_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_send text DEFAULT 'waiting'::text) RETURNS public.email_send_queue
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare d public.email_drafts; q public.email_send_queue; t timestamptz:=clock_timestamp();
begin
  select * into d from public.email_drafts where id=p_draft_id and user_id=p_user_id for update;
  if not found then raise exception 'Draft not found'; end if;
  select * into q from public.email_send_queue where draft_id=d.id and user_id=p_user_id and state in ('pending','claimed');
  if found then return q; end if;
  -- Scheduling a held message again replaces the held send, so it cannot go twice.
  update public.email_send_queue set state='cancelled',completed_at=t where draft_id=d.id and user_id=p_user_id and state='held';
  if d.state::text not in ('draft','failed','bounced','complained') then raise exception 'Draft is not editable'; end if;
  if p_expected is not null and d.updated_at<>p_expected then raise exception 'Draft changed'; end if;
  if nullif(btrim(d.subject),'') is null or cardinality(d.to_emails)=0 then raise exception 'Subject and recipient required'; end if;
  if exists(select 1 from public.email_send_attempts where draft_id=d.id and status in ('claimed','sending','unknown','succeeded')) then raise exception 'Send outcome requires review'; end if;
  if p_send_at is not null and (p_send_at<t or p_send_at>t+interval '365 days') then raise exception 'Invalid send time'; end if;
  insert into public.email_send_queue(user_id,draft_id,subject,expected_updated_at,send_at,undo_until,after_send)
    values(p_user_id,d.id,d.subject,d.updated_at,greatest(coalesce(p_send_at,t+interval '10 seconds'),t+interval '10 seconds'),t+interval '10 seconds',case when p_after_send='done' then 'done' else 'waiting' end)
    returning * into q;
  return q;
end $$;

revoke all on function public.om_release_held_email_send(uuid, uuid) from public;
grant all on function public.om_release_held_email_send(uuid, uuid) to service_role;

alter table public.manager_update_devices drop constraint manager_update_devices_transport_check;
alter table public.manager_update_devices add constraint manager_update_devices_transport_check
  check (transport = any (array['webpush', 'fcm', 'desktop']));
