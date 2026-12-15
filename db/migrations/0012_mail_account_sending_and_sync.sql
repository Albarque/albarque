-- Mailbox accounts: the name shown beside the address on sent mail, a switch for
-- new-mail notifications, and two-way sync on by default for new accounts.
-- Existing accounts keep their current two-way sync choice.
alter table public.email_accounts
  add column if not exists display_name text,
  add column if not exists notify_new_mail boolean not null default true;
alter table public.email_accounts
  drop constraint if exists email_accounts_display_name_check;
alter table public.email_accounts
  add constraint email_accounts_display_name_check
  check (display_name is null or (char_length(display_name) <= 120 and display_name !~ '[\r\n]'));
alter table public.email_accounts
  alter column sync_actions set default true;
