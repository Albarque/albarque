-- Newsletters and other bulk mail are triaged by rules, without AI, and never become Updates.
-- "Read with AI" on a sender's profile makes an exception: their mail gets full AI triage
-- and is judged for Updates like mail from a person.
alter table public.email_sender_profiles
  add column if not exists read_with_ai boolean not null default false;
