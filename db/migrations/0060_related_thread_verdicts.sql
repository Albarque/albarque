-- AI topic matching for related mail threads. When an AI provider is connected
-- and the account allows AI, a background queue asks whether two threads with
-- the same outside person are about the same matter, using only their subjects
-- and saved triage summaries. Each pair is judged once; the verdict is kept
-- here so opening mail never waits on, or triggers, an AI call.

create table if not exists public.email_related_thread_verdicts (
  user_id uuid not null references auth.users(id) on delete cascade,
  account_key text not null default '',
  thread_a text not null,
  thread_b text not null,
  related boolean not null,
  confidence real not null check (confidence >= 0 and confidence <= 1),
  judged_at timestamptz not null default now(),
  primary key (user_id, account_key, thread_a, thread_b),
  check (thread_a < thread_b)
);
create index if not exists email_related_thread_verdicts_b_idx
  on public.email_related_thread_verdicts (user_id, account_key, thread_b);
alter table public.email_related_thread_verdicts enable row level security;
