-- Before 0026, Updates could not read mail from connected mailboxes, but the
-- scan time still moved forward. Move it back once so the next scan looks at
-- the past week (never before the user's watch start).
update public.manager_proactive_settings
   set connected_scanned_at = greatest(watch_after, now() - interval '7 days')
 where connected_scanned_at is not null
   and connected_scanned_at > greatest(watch_after, now() - interval '7 days');
