-- A deterministic, mailbox-scoped Personal rule condition for repetitive mail.
alter table public.email_triage_rule_conditions
  drop constraint email_triage_rule_conditions_match_type_check,
  add constraint email_triage_rule_conditions_match_type_check
    check (match_type in (
      'exact_sender', 'authenticated_sender', 'list_id', 'authenticated_domain',
      'subject_contains', 'text_contains', 'semantic_matches', 'sender_domain',
      'recipient', 'account', 'sender_name_contains', 'has_attachment', 'notification_pattern'
    ));

-- Omit oversized input before sending it to Node. A partial body cannot
-- establish that a notice is routine or that it lacks a direct request.
create view public.email_notification_rule_samples
with (security_invoker = true) as
select id, user_id, account_id, normalized_from_email, sender, subject,
       text_body, html_body, direction, received_at, dmarc_result,
       case when jsonb_typeof(attachment_summaries) = 'array'
              and attachment_summaries <> '[]'::jsonb
            then '[{}]'::jsonb else '[]'::jsonb end as attachment_summaries,
       triage_queue, triage_disposition
from public.email_messages
where coalesce(octet_length(text_body), 0)
    + coalesce(octet_length(html_body), 0) <= 8192
  and octet_length(subject) <= 2048;

revoke all on public.email_notification_rule_samples from public, anon, authenticated;
grant select on public.email_notification_rule_samples to service_role;
