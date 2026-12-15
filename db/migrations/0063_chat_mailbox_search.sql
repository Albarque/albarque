-- Explicit permission for interactive live mailbox search. Existing accounts
-- keep their current settings for sync, saved mail and automatic processing.
alter table public.email_accounts
  add column chat_search_enabled boolean not null default false;
