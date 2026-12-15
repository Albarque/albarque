-- Existing RSVP drafts have no verified revision and must be prepared again.
alter table public.email_drafts
  add column if not exists calendar_invite_revision text;
