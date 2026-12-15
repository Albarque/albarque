-- "Never put in" rules: a rule set can keep matching mail out of a Mail status
-- (exclude_workflow) or a category (exclude_category) and let triage choose
-- among the rest. The excluded status or category reuses the target columns.
alter table public.email_triage_rule_sets
  drop constraint if exists email_triage_rule_sets_target_kind_check;
alter table public.email_triage_rule_sets
  add constraint email_triage_rule_sets_target_kind_check
  check (target_kind = any (array['workflow', 'category', 'priority', 'protection', 'exclude_workflow', 'exclude_category']));
alter table public.email_triage_rule_sets
  drop constraint if exists email_triage_rule_sets_check;
alter table public.email_triage_rule_sets
  add constraint email_triage_rule_sets_check check (
    (target_kind = 'workflow'
      and target_workflow_view = any (array['suggestions', 'important', 'waiting', 'fyi', 'done', 'spam', 'trash'])
      and target_label_id is null and target_priority is null and target_protection is null)
    or (target_kind = 'category'
      and target_label_id is not null
      and target_workflow_view is null and target_priority is null and target_protection is null)
    or (target_kind = 'priority'
      and target_priority = any (array['high', 'medium', 'low'])
      and target_workflow_view is null and target_label_id is null and target_protection is null)
    or (target_kind = 'protection'
      and target_protection = 'never_spam'
      and target_workflow_view is null and target_label_id is null and target_priority is null)
    or (target_kind = 'exclude_workflow'
      and target_workflow_view = any (array['suggestions', 'important', 'waiting', 'fyi', 'done'])
      and target_label_id is null and target_priority is null and target_protection is null
      and category_workflow_view is null)
    or (target_kind = 'exclude_category'
      and target_label_id is not null
      and target_workflow_view is null and target_priority is null and target_protection is null
      and category_workflow_view is null)
  );
