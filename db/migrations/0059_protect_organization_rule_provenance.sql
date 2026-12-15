-- Ownership of a message does not grant authority to attribute it to a shared rule.
create function public.om_protect_organization_rule_provenance() returns trigger
language plpgsql security invoker
set search_path to 'public', 'pg_temp'
as $$
declare
  previous_rule uuid;
  previous_evidence jsonb;
begin
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'UPDATE' then
      previous_rule := old.matched_organization_rule_id;
      previous_evidence := old.triage_decision_evidence->'organizationRule';
    end if;
    if new.matched_organization_rule_id is distinct from previous_rule
       or (new.triage_decision_evidence->'organizationRule') is distinct from previous_evidence then
      raise exception 'Organization rule attribution is server managed.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger protect_organization_rule_provenance
before insert or update on public.email_messages
for each row execute function public.om_protect_organization_rule_provenance();
