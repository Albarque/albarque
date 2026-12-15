-- The hosted service only allowed its two triage models here. The desktop
-- uses whatever model the person connects, so drop those model checks.
alter table public.email_triage_runtime_settings
  drop constraint if exists email_triage_runtime_settings_check1,
  drop constraint if exists email_triage_runtime_settings_model_check;
