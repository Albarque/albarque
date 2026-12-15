-- Triage settlement: one database call persists a whole Triage Decision.
--
-- om_apply_email_triage_update keeps its signature, so the SQL callers that
-- already use it (conversation lifecycle, Send and done, forwarding, restore)
-- are unchanged. Its patch may now also carry the layers of a settlement:
--
--   top-level keys      the acting actor's own placement (as before): queue,
--                       priority, disposition, flags, dueAt, confidence, reason,
--                       label operations, expectedUpdatedAt, resetLockedFields
--   respectPersonalClaims  the top-level placement is a classification and
--                       yields to fields a Personal rule has claimed
--   personalRule        a matched Personal rule: its placement, claimed fields,
--                       provenance and the rules whose counters to advance
--   organizationRule    matched Organization rules (ADR-0001)
--   copy                summary, suggested action, classifier source, LLM use,
--                       system reason and decision evidence
--
-- Precedence, lowest to highest: stored row < classification < Organization
-- rule < Personal rule, with user locks over every non-user actor. The Agent
-- (and every other actor except the User, Personal rules and provider
-- placement) never sets Trash: an attempted Trash becomes Archived and the
-- reason says why. Status, labels, copy, evidence, the audit event and rule
-- match counters are written in this one transaction.
--
-- om_apply_email_organization_triage_rules (recent application by an
-- administrator) now delegates to the same function in strict mode, so there
-- is one implementation of Organization rule application.

create or replace function public.om_apply_email_triage_update(
  p_user_id uuid,
  p_message_id uuid,
  p_patch jsonb,
  p_actor text default 'user'::text
) returns public.email_messages
    language plpgsql security definer
    set search_path to 'public'
    as $$
declare
  before_row public.email_messages%rowtype;
  after_row public.email_messages%rowtype;
  personal jsonb := case when jsonb_typeof(p_patch->'personalRule') = 'object' then p_patch->'personalRule' end;
  org jsonb := case when jsonb_typeof(p_patch->'organizationRule') = 'object' then p_patch->'organizationRule' end;
  copy jsonb := case when jsonb_typeof(p_patch->'copy') = 'object' then p_patch->'copy' end;
  respect_claims boolean := coalesce((p_patch->>'respectPersonalClaims')::boolean, false);
  label_keys constant text[] := array['addLabelIds', 'suggestLabelIds', 'acceptSuggestedLabelIds',
    'dismissSuggestedLabelIds', 'clearDismissedLabelIds', 'clearLabelIds', 'removeLabelIds'];
  has_direct boolean;
  touches boolean;
  stored_source text;
  event_actor text;
  locked text[];
  claims text[] := '{}';
  never_spam boolean := false;
  labels_mutable boolean;
  trash_guarded boolean := false;
  trash_note constant text := 'Trash is the User''s decision, so the Manager archived this message instead.';
  c_queue text; c_priority text; c_disposition text;
  c_has_flags boolean; c_has_due boolean;
  next_queue text; next_priority text; next_disposition text;
  next_flags text[]; next_due_at timestamptz; next_confidence numeric(4,3);
  next_reason text; next_locked text[]; next_source text;
  touched text[] := '{}';
  org_ids uuid[];
  org_queue text;
  org_priority text;
  org_routes boolean := false;
  org_repeat boolean := false;
  event_type text;
begin
  if p_actor not in ('agent', 'fallback', 'user', 'system', 'provider', 'personal_rule', 'organization_rule') then
    raise exception 'Unsupported triage actor: %', p_actor;
  end if;
  -- Stored provenance keeps its existing vocabulary.
  stored_source := case p_actor when 'provider' then 'gmail_label'
    when 'personal_rule' then 'system' when 'organization_rule' then 'system' else p_actor end;
  event_actor := case when p_actor in ('provider', 'personal_rule', 'organization_rule') then 'system' else p_actor end;

  if org is not null then
    org_ids := array(select jsonb_array_elements_text(coalesce(org->'ruleIds', '[]'::jsonb))::uuid);
    org_queue := nullif(org->>'queue', '');
    org_priority := nullif(org->>'priority', '');
    if coalesce(cardinality(org_ids), 0) = 0 then
      raise exception 'At least one organization rule is required.';
    end if;
    if org_queue is null and org_priority is null then
      raise exception 'An organization rule needs a route or priority.';
    end if;
    if org_queue is not null and org_queue not in ('to_do', 'review', 'waiting', 'fyi') then
      raise exception 'Organization rules can route only within Inbox.';
    end if;
    if org_priority is not null and org_priority not in ('high', 'medium', 'low') then
      raise exception 'Invalid organization-rule priority.';
    end if;
    if exists (
      select 1
      from unnest(org_ids) requested(id)
      left join public.email_organization_triage_rules rule on rule.id = requested.id
      where rule.id is null
         or rule.organization_scope <> (org->>'scope')
         or rule.status not in ('active', 'needs_review')
         or (org_queue is null and (rule.target_workflow_view is not null
           or rule.target_priority is distinct from org_priority))
         or (org_queue is not null and rule.target_workflow_view is null)
    ) then
      raise exception 'Organization rule is not active in the current organization.';
    end if;
  end if;

  select * into before_row
  from public.email_messages
  where user_id = p_user_id and id = p_message_id
  for update;
  if not found then
    raise exception 'Email message not found.';
  end if;

  if p_patch ? 'expectedUpdatedAt' and p_patch->>'expectedUpdatedAt' is not null then
    if before_row.triage_updated_at is distinct from (p_patch->>'expectedUpdatedAt')::timestamptz then
      raise exception '[conflict] This message changed. Refresh Inbox and try again.';
    end if;
  end if;

  locked := coalesce(before_row.triage_user_locked_fields, '{}'::text[]);

  -- Organization rules apply only after user locks and Personal rules, and
  -- never to mail outside Inbox. A recent application (strict) refuses; a
  -- settlement leaves the effect out and lets the rest of the decision stand.
  if org is not null then
    if personal is not null
       or before_row.matched_rule_id is not null
       or before_row.classifier_source in ('user', 'user_rule')
       or coalesce(before_row.triage_disposition, 'inbox') <> 'inbox'
       or locked && array['queue', 'priority', 'disposition']::text[] then
      if coalesce((org->>'strict')::boolean, false) then
        raise exception 'User policy or non-Inbox state protects this message.';
      end if;
      org := null;
    else
      org_routes := org_queue is not null;
      -- The intake and durable worker can see the same priority effect. Count
      -- that application once, including retries of the atomic write.
      org_repeat := org_queue is null and before_row.triage_priority = org_priority
        and before_row.triage_decision_evidence->'organizationRule'->'priorityOnly' = 'true'::jsonb
        and before_row.triage_decision_evidence->'organizationRule'->'ids' = to_jsonb(org_ids);
    end if;
  end if;

  has_direct := exists (
    select 1 from jsonb_object_keys(p_patch) key
    where key in ('queue', 'priority', 'disposition', 'flags', 'dueAt', 'confidence', 'reason', 'resetLockedFields')
       or key = any(label_keys)
  );
  touches := has_direct or personal is not null or (org is not null and not org_repeat);

  if not touches and copy is null then
    return before_row;
  end if;

  -- Labels. The Personal rule layer is a system placement and respects a labels lock.
  labels_mutable := p_actor = 'user' or not ('labels' = any(locked));
  if exists (
    select 1
    from jsonb_array_elements_text(
      (case when labels_mutable then
        coalesce(p_patch->'addLabelIds', '[]'::jsonb) ||
        coalesce(p_patch->'suggestLabelIds', '[]'::jsonb) ||
        coalesce(p_patch->'acceptSuggestedLabelIds', '[]'::jsonb) ||
        coalesce(p_patch->'dismissSuggestedLabelIds', '[]'::jsonb) ||
        coalesce(p_patch->'clearDismissedLabelIds', '[]'::jsonb) ||
        coalesce(p_patch->'clearLabelIds', '[]'::jsonb) ||
        coalesce(p_patch->'removeLabelIds', '[]'::jsonb)
      else '[]'::jsonb end) ||
      (case when personal is not null and not ('labels' = any(locked))
        then coalesce(personal->'addLabelIds', '[]'::jsonb) else '[]'::jsonb end)
    ) as requested(label_id)
    left join public.email_labels label
      on label.id = requested.label_id::uuid
     and label.user_id = p_user_id
     and label.status = 'active'
    where label.id is null
  ) then
    raise exception 'One or more labels are not active or do not belong to the user.';
  end if;

  if labels_mutable then
    -- Agent/fallback applies labels directly.
    if p_patch ? 'addLabelIds' then
      insert into public.email_message_labels (user_id, message_id, label_id, source, confidence, reason, assignment_state, updated_at)
      select p_user_id, p_message_id, requested.label_id::uuid, event_actor,
        case when p_patch ? 'confidence' then (p_patch->>'confidence')::numeric(4,3) else null end,
        coalesce(p_patch->>'reason', ''), 'applied', now()
      from jsonb_array_elements_text(p_patch->'addLabelIds') as requested(label_id)
      on conflict (message_id, label_id) do update
      set source = excluded.source, confidence = excluded.confidence, reason = excluded.reason,
          assignment_state = 'applied', updated_at = now();
    end if;

    -- Agent/fallback suggests labels; a dismissal stands.
    if p_patch ? 'suggestLabelIds' then
      insert into public.email_message_labels (user_id, message_id, label_id, source, confidence, reason, assignment_state, updated_at)
      select p_user_id, p_message_id, requested.label_id::uuid, event_actor,
        case when p_patch ? 'confidence' then (p_patch->>'confidence')::numeric(4,3) else null end,
        coalesce(p_patch->>'reason', ''), 'suggested', now()
      from jsonb_array_elements_text(p_patch->'suggestLabelIds') as requested(label_id)
      on conflict (message_id, label_id) do update
      set source = excluded.source, confidence = excluded.confidence, reason = excluded.reason,
          assignment_state = 'suggested', updated_at = now()
      where public.email_message_labels.assignment_state <> 'dismissed';
    end if;

    -- User accepts a suggested label.
    if p_patch ? 'acceptSuggestedLabelIds' then
      update public.email_message_labels existing
      set assignment_state = 'applied', source = 'user', decided_at = now(), updated_at = now()
      from jsonb_array_elements_text(p_patch->'acceptSuggestedLabelIds') as requested(label_id)
      where existing.user_id = p_user_id and existing.message_id = p_message_id
        and existing.label_id = requested.label_id::uuid and existing.assignment_state = 'suggested';
    end if;

    -- User dismisses a suggested label (or removes an applied one).
    if p_patch ? 'dismissSuggestedLabelIds' then
      update public.email_message_labels existing
      set assignment_state = 'dismissed', source = 'user', decided_at = now(), updated_at = now()
      from jsonb_array_elements_text(p_patch->'dismissSuggestedLabelIds') as requested(label_id)
      where existing.user_id = p_user_id and existing.message_id = p_message_id
        and existing.label_id = requested.label_id::uuid and existing.assignment_state in ('applied', 'suggested');
    end if;

    -- User clears a dismissed override, making the label eligible again.
    if p_patch ? 'clearDismissedLabelIds' then
      delete from public.email_message_labels existing
      using jsonb_array_elements_text(p_patch->'clearDismissedLabelIds') as requested(label_id)
      where existing.user_id = p_user_id and existing.message_id = p_message_id
        and existing.label_id = requested.label_id::uuid and existing.assignment_state = 'dismissed';
    end if;

    -- Agent/fallback internal cleanup of stale applied labels (not a user dismissal).
    if p_patch ? 'clearLabelIds' then
      delete from public.email_message_labels existing
      using jsonb_array_elements_text(p_patch->'clearLabelIds') as requested(label_id)
      where existing.user_id = p_user_id and existing.message_id = p_message_id
        and existing.label_id = requested.label_id::uuid and existing.assignment_state = 'applied'
        and existing.source in ('agent', 'fallback');
    end if;

    -- Legacy/user removal of an applied label writes dismissed instead of deleting.
    if p_patch ? 'removeLabelIds' then
      update public.email_message_labels existing
      set assignment_state = 'dismissed', source = 'user', decided_at = now(), updated_at = now()
      from jsonb_array_elements_text(p_patch->'removeLabelIds') as requested(label_id)
      where existing.user_id = p_user_id and existing.message_id = p_message_id
        and existing.label_id = requested.label_id::uuid and existing.assignment_state in ('applied', 'suggested');
    end if;
  end if;

  if personal is not null and personal ? 'addLabelIds' and not ('labels' = any(locked)) then
    insert into public.email_message_labels (user_id, message_id, label_id, source, confidence, reason, assignment_state, updated_at)
    select p_user_id, p_message_id, requested.label_id::uuid, 'system', null,
      coalesce(personal->>'reason', ''), 'applied', now()
    from jsonb_array_elements_text(personal->'addLabelIds') as requested(label_id)
    on conflict (message_id, label_id) do update
    set source = excluded.source, confidence = excluded.confidence, reason = excluded.reason,
        assignment_state = 'applied', updated_at = now();
  end if;

  -- Layer 1: the actor's own placement.
  c_queue := p_patch->>'queue';
  c_priority := p_patch->>'priority';
  c_disposition := p_patch->>'disposition';
  c_has_flags := p_patch ? 'flags';
  c_has_due := p_patch ? 'dueAt';

  if p_actor <> 'user' then
    if 'queue' = any(locked) then c_queue := null; end if;
    if 'priority' = any(locked) then c_priority := null; end if;
    if 'disposition' = any(locked) then c_disposition := null; end if;
    if 'flags' = any(locked) then c_has_flags := false; end if;
    if 'due_at' = any(locked) then c_has_due := false; end if;
  end if;

  if respect_claims then
    claims := array(
      select jsonb_array_elements_text(coalesce(before_row.triage_decision_evidence->'userRules'->'claimedFields', '[]'::jsonb))
      union
      select jsonb_array_elements_text(coalesce(personal->'claimedFields', '[]'::jsonb))
    );
    never_spam := coalesce((before_row.triage_decision_evidence->'userRules'->>'neverSpam')::boolean, false)
      or coalesce((personal->>'neverSpam')::boolean, false);
    if 'queue' = any(claims) then c_queue := null; end if;
    if 'priority' = any(claims) then c_priority := null; end if;
    if 'disposition' = any(claims) then c_disposition := null; end if;
    if 'flags' = any(claims) then c_has_flags := false; end if;
    if 'due_at' = any(claims) then c_has_due := false; end if;
    if never_spam and c_disposition = 'spam' then c_disposition := 'inbox'; end if;
  end if;

  -- The Trash guard, once locks and claims have had their say: only a Trash
  -- this actor would actually write becomes Archived.
  if c_disposition = 'trash' and p_actor not in ('user', 'provider', 'personal_rule') then
    c_disposition := 'archived';
    trash_guarded := true;
  end if;

  next_queue := coalesce(c_queue, before_row.triage_queue);
  next_priority := coalesce(c_priority, before_row.triage_priority);
  next_disposition := coalesce(c_disposition, before_row.triage_disposition);
  next_flags := case when c_has_flags then array(select jsonb_array_elements_text(p_patch->'flags'))
    else before_row.triage_flags end;
  next_due_at := case
    when c_has_due and p_patch->>'dueAt' is not null and p_patch->>'dueAt' <> '' then (p_patch->>'dueAt')::timestamptz
    when c_has_due then null
    else before_row.triage_due_at
  end;
  next_confidence := case
    when p_patch ? 'confidence' and p_patch->>'confidence' is not null then (p_patch->>'confidence')::numeric(4,3)
    else before_row.triage_confidence
  end;

  -- Layer 2: Organization rules. Protection above already excluded locked fields.
  if org is not null then
    if org_queue is not null then
      next_queue := org_queue;
      next_disposition := 'inbox';
    end if;
    if org_priority is not null then next_priority := org_priority; end if;
  end if;

  -- Layer 3: the Personal rule, a system placement under user locks.
  if personal is not null then
    if personal ? 'queue' and not ('queue' = any(locked)) then next_queue := personal->>'queue'; end if;
    if personal ? 'priority' and not ('priority' = any(locked)) then next_priority := personal->>'priority'; end if;
    if personal ? 'disposition' and not ('disposition' = any(locked)) then next_disposition := personal->>'disposition'; end if;
  end if;

  -- A later layer may have placed the message elsewhere; then nothing was archived.
  if trash_guarded and next_disposition <> 'archived' then
    trash_guarded := false;
  end if;

  next_reason := coalesce(
    case when org_routes then left(org->>'intent', 2000) end,
    p_patch->>'reason',
    personal->>'reason',
    before_row.triage_reason,
    ''
  );
  if trash_guarded then
    next_reason := btrim(next_reason || ' ' || trash_note);
  end if;

  next_locked := locked;
  if p_patch ? 'resetLockedFields' then
    next_locked := array(
      select field from unnest(next_locked) field
      where field <> all(array(select jsonb_array_elements_text(p_patch->'resetLockedFields')))
    );
  end if;
  if p_actor = 'user' then
    if p_patch ? 'queue' then touched := array_append(touched, 'queue'); end if;
    if p_patch ? 'priority' then touched := array_append(touched, 'priority'); end if;
    if p_patch ? 'disposition' then touched := array_append(touched, 'disposition'); end if;
    if p_patch ? 'flags' then touched := array_append(touched, 'flags'); end if;
    if p_patch ? 'dueAt' then touched := array_append(touched, 'due_at'); end if;
    -- Labels are not locked by new edits.
    next_locked := array(select distinct field from unnest(coalesce(next_locked, '{}'::text[]) || touched) field);
  end if;

  next_source := case
    when has_direct then stored_source
    when personal is not null or org_routes then 'system'
    else before_row.triage_source
  end;

  update public.email_messages
  set
    triage_queue = next_queue,
    triage_priority = next_priority,
    triage_disposition = next_disposition,
    triage_flags = coalesce(next_flags, '{}'::text[]),
    triage_due_at = next_due_at,
    triage_confidence = next_confidence,
    triage_reason = next_reason,
    triage_user_locked_fields = coalesce(next_locked, '{}'::text[]),
    triage_version = case when touches then 2 else before_row.triage_version end,
    triage_source = next_source,
    triage_updated_at = case when touches then now() else before_row.triage_updated_at end,
    triage_summary = coalesce(copy->>'summary', before_row.triage_summary),
    triage_suggested_action = coalesce(copy->>'suggestedAction', before_row.triage_suggested_action),
    triage_system_reason = case when copy ? 'systemReason' then copy->>'systemReason' else before_row.triage_system_reason end,
    classifier_source = case
      when personal is not null then coalesce(personal->>'classifierSource', 'user_rule')
      when org_routes then 'organization_rule'
      when copy ? 'classifierSource' then
        case when before_row.matched_rule_id is not null then 'user_rule' else copy->>'classifierSource' end
      else before_row.classifier_source
    end,
    matched_rule_id = case
      when personal is not null then nullif(personal->>'matchedRuleId', '')::uuid
      else before_row.matched_rule_id
    end,
    matched_organization_rule_id = case
      when personal is not null then null
      when org_routes then org_ids[1]
      when copy ? 'classifierSource' then null
      else before_row.matched_organization_rule_id
    end,
    llm_called = case
      when copy ? 'llmCalled' then (copy->>'llmCalled')::boolean
      when personal is not null or org_routes then false
      else before_row.llm_called
    end,
    triage_decision_evidence = coalesce(before_row.triage_decision_evidence, '{}'::jsonb)
      || coalesce(copy->'evidence', '{}'::jsonb)
      || case when personal is not null then jsonb_build_object('userRules', coalesce(personal->'evidence', '{}'::jsonb)) else '{}'::jsonb end
      || case when org is not null and not org_repeat then jsonb_build_object('organizationRule', jsonb_build_object(
           'ids', to_jsonb(org_ids), 'source', org->>'source', 'version', (org->>'version')::integer
         ) || case when org_queue is null then jsonb_build_object('priorityOnly', true) else '{}'::jsonb end)
         else '{}'::jsonb end
      || case when trash_guarded then jsonb_build_object('trashGuard', trash_note) else '{}'::jsonb end
  where user_id = p_user_id and id = p_message_id
  returning * into after_row;

  if touches then
    event_type := case
      when p_actor = 'user' then 'corrected'
      when before_row.triage_updated_at is null then 'classified'
      else 'reclassified'
    end;
    insert into public.email_triage_events (user_id, message_id, actor, event_type, before_json, after_json, reason)
    values (
      p_user_id,
      p_message_id,
      event_actor,
      event_type,
      public.om_email_triage_audit_snapshot(before_row, p_user_id, p_message_id)
        || case when org is not null and not org_repeat
             then jsonb_build_object('matched_organization_rule_id', before_row.matched_organization_rule_id)
             else '{}'::jsonb end,
      public.om_email_triage_audit_snapshot(after_row, p_user_id, p_message_id)
        || case when org is not null and not org_repeat
             then jsonb_build_object('matched_organization_rule_id', org_ids[1], 'organization_rule_ids', to_jsonb(org_ids))
             else '{}'::jsonb end,
      next_reason
    );
  end if;

  if personal is not null then
    update public.email_triage_rules
    set match_count = coalesce(match_count, 0) + 1, last_matched_at = now()
    where user_id = p_user_id
      and id in (select jsonb_array_elements_text(coalesce(personal->'ruleIds', '[]'::jsonb))::uuid);
    update public.email_triage_rule_sets
    set match_count = coalesce(match_count, 0) + 1, last_matched_at = now()
    where user_id = p_user_id
      and id in (select jsonb_array_elements_text(coalesce(personal->'ruleSetIds', '[]'::jsonb))::uuid);
  end if;

  if org is not null and not org_repeat then
    update public.email_organization_triage_rules
    set match_count = coalesce(match_count, 0) + 1, last_matched_at = now(), updated_at = now()
    where id = any(org_ids) and organization_scope = org->>'scope';
  end if;

  return after_row;
end;
$$;

create or replace function public.om_apply_email_organization_triage_rules(
  p_organization_scope text,
  p_user_id uuid,
  p_message_id uuid,
  p_rule_ids uuid[],
  p_queue text,
  p_priority text,
  p_intent text,
  p_source text,
  p_version integer
) returns public.email_messages
    language plpgsql security definer
    set search_path to 'public', 'pg_temp'
    as $$
begin
  return public.om_apply_email_triage_update(
    p_user_id,
    p_message_id,
    jsonb_build_object('organizationRule', jsonb_build_object(
      'scope', p_organization_scope, 'ruleIds', to_jsonb(p_rule_ids), 'queue', p_queue,
      'priority', p_priority, 'intent', p_intent, 'source', p_source, 'version', p_version, 'strict', true
    )),
    'organization_rule'
  );
end;
$$;
