-- Keep the FK name used by PostgREST embeds. The join now matches both keys.
-- Preserve legacy drafts for review. Older mismatched links do not join to a
-- message, and new links or changes to either key must satisfy the constraint.
alter table public.email_drafts
  drop constraint email_drafts_message_id_fkey,
  add constraint email_drafts_message_id_fkey
    foreign key (user_id, message_id)
    references public.email_messages (user_id, id)
    on delete cascade not valid;

notify pgrst, 'reload schema';
