-- Keeping contacts up to date (hosted-leftovers audit, H4). The first-run rows
-- in 0002_seed.sql copied the hosted service's pause switch, which was off, so
-- every automatic contact update failed with CONTACT_RECONCILIATION_PAUSED and
-- was retried every 15 minutes, and new facts about people who were already
-- contacts were dropped. Albarque turns both on: safe additions to empty fields
-- apply by themselves, everything else becomes a review card.

insert into public.contact_reconciliation_control (singleton, enabled, reviews_enabled)
values (true, true, true)
on conflict (singleton) do update set enabled = true, reviews_enabled = true;
