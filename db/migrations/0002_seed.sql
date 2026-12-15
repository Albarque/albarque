-- Rows the app expects to exist from the start.

insert into public.contact_reconciliation_control values (true, false, false)
on conflict do nothing;

-- Mail triage worker profiles from the hosted service. The triage runtime still
-- reads them; they are replaced when triage runs on the user's own AI provider.
insert into public.email_triage_worker_profiles values
  ('deepseek-primary', 'DeepSeek V4 Flash', 'deepseek', 'deepseek/deepseek-v4-flash', 'deepseek-account-primary', false, 20, 5, 5, now(), null, null),
  ('minimax-primary', 'MiniMax M3', 'minimax-portal', 'minimax-portal/MiniMax-M3', 'minimax-account-primary', true, 20, 5, 95, now(), null, null)
on conflict do nothing;

insert into public.email_triage_runtime_settings values (true, 20, 5, 'minimax/MiniMax-M3', now(), null)
on conflict do nothing;

-- Storage buckets. Files are kept in the data folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('email-attachments', 'email-attachments', false, null, null),
  ('product-feedback', 'product-feedback', false, 10485760, '{image/jpeg,image/png,image/webp}'),
  ('relationship-avatars', 'relationship-avatars', false, 2097152, '{image/jpeg,image/png,image/webp}'),
  ('knowledge-files', 'knowledge-files', false, 4194304, null)
on conflict do nothing;
