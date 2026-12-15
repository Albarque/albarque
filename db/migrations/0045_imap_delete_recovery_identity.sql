-- Keep verification evidence after the local copy is deleted. Legacy jobs have no digest
-- and can only use a still-valid provider UID.
alter table public.email_mailbox_actions
  add column if not exists imap_source_hash text;
