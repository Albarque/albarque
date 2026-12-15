-- Why a mailbox sync stopped, as a fixed category.
--
-- last_error keeps its generic sentence. The panel could only say "Sync
-- interrupted", so a full disk, a missing Google permission and a provider
-- rate limit all looked the same. The app now stores one of the categories
-- in src/lib/mail-account-health.ts here and explains it. It is never
-- provider or mailbox text. A successful sync or a reconnect clears it.

alter table public.email_accounts add column if not exists last_error_reason text;
