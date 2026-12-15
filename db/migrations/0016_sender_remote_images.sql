-- Remote images in mail are hidden for spam and for senders the user has not dealt with.
-- "Always show images from this sender" is kept on the sender's profile.
alter table public.email_sender_profiles
  add column if not exists show_remote_images boolean not null default false;
