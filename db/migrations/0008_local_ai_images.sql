-- A model saved in Settings was marked for JSON and tools only, so no request
-- with an attached picture ever matched it.
update public.llm_models m
set capabilities = array_append(m.capabilities, 'image')
from public.llm_connections c
where c.id = m.connection_id
  and c.runtime_ref = 'local-ai'
  and not ('image' = any(m.capabilities));
