-- Delete forever: Albarque's copy goes at once, and the mailbox copy follows. When the account
-- is busy, the queued deletion keeps the mailbox's own ids, because Albarque's row is gone.
alter table public.email_mailbox_actions alter column message_id drop not null;
alter table public.email_mailbox_actions drop constraint if exists email_mailbox_actions_message_id_fkey;
alter table public.email_mailbox_actions
  add constraint email_mailbox_actions_message_id_fkey
  foreign key (message_id) references public.email_messages(id) on delete set null;
alter table public.email_mailbox_actions
  add column if not exists provider_id text,
  add column if not exists provider_folder text,
  add column if not exists message_header text;
