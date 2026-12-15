-- Rule-set conditions gain sender domain, recipient, account, sender name and
-- attachment checks, and an "Except when" flag that inverts a condition.
-- The older single-condition rules in email_triage_rules keep their types.
alter table public.email_triage_rule_conditions
  drop constraint if exists email_triage_rule_conditions_match_type_check;
alter table public.email_triage_rule_conditions
  add constraint email_triage_rule_conditions_match_type_check
  check (match_type = any (array[
    'exact_sender', 'authenticated_sender', 'list_id', 'authenticated_domain',
    'subject_contains', 'text_contains', 'semantic_matches',
    'sender_domain', 'recipient', 'account', 'sender_name_contains', 'has_attachment'
  ]));
alter table public.email_triage_rule_conditions
  add column if not exists negated boolean not null default false;
alter table public.email_triage_rule_conditions
  add constraint email_triage_rule_conditions_negated_meaning_check
  check (not (negated and match_type = 'semantic_matches'));
