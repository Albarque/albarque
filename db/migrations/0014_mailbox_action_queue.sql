-- Mailbox changes (archive, trash, read, star, move...) that could not reach the provider at
-- once, usually because a sync held the account. The change is already applied in Albarque;
-- the next sync pass, or the next action on the account, sends it to the mailbox. One row per
-- message and kind of change: a newer change of the same kind replaces an older one.
create table if not exists public.email_mailbox_actions (
  id uuid default gen_random_uuid() primary key,
  user_id uuid not null,
  account_id uuid not null references public.email_accounts(id) on delete cascade,
  message_id uuid not null references public.email_messages(id) on delete cascade,
  action_group text not null check (action_group in ('location', 'read', 'flag')),
  action text not null check (action in ('read', 'unread', 'archive', 'trash', 'flag', 'unflag', 'spam', 'not_spam', 'restore', 'move', 'delete')),
  folder_id uuid references public.email_account_folders(id) on delete cascade,
  attempts integer not null default 0,
  last_error text,
  next_attempt_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, message_id, action_group)
);
create index if not exists email_mailbox_actions_due on public.email_mailbox_actions (account_id, next_attempt_at);
alter table public.email_mailbox_actions enable row level security;
