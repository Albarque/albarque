-- Note edits as proposals (Phase 4f-iv). The Manager's edits to existing notes
-- now wait for the user's approval, so a pending change can be an
-- update_note. The hosted service only ever applied those directly, and its
-- check on pending changes left the kind out. The proposal functions already
-- label and target update_note.

alter table public.pending_workspace_mutations drop constraint pending_workspace_mutations_kind_check;

alter table public.pending_workspace_mutations add constraint pending_workspace_mutations_kind_check check (
  kind = any (array[
    'create_note', 'update_note', 'create_folder', 'update_session',
    'create_contact', 'update_contact', 'create_opportunity', 'update_opportunity',
    'create_task', 'update_task', 'create_calendar_item', 'update_calendar_item',
    'create_plan', 'update_plan', 'create_affiliation', 'update_affiliation', 'add_contact_tag'
  ])
);
