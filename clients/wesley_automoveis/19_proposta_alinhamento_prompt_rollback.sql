-- PROPOSTA, NÃO APLICADA. Desfaz 19_proposta_alinhamento_prompt.sql: volta o prompt e a revisão guardados na aplicação.
-- Aborta se o prompt tiver sido editado depois, para não apagar mudança mais nova.
begin;

do $$
declare
  t constant uuid := '74b57037-9349-4a9e-889c-b65fb63c983a';
  s jsonb;
begin
  select settings into s from public.tenant_settings where tenant_id = t for update;
  if s->'prompt_snapshot_before_v14_26' is null
    or s->>'prompt_revision' is distinct from 'wesley-sales-v14.26-single-source'
    or md5(s->>'system_prompt') is distinct from s#>>'{prompt_snapshot_before_v14_26,applied_md5}' then
    raise exception 'PROMPT_MUDOU';
  end if;
  update public.tenant_settings
  set settings = (settings - 'prompt_snapshot_before_v14_26') || jsonb_build_object(
      'system_prompt', s#>>'{prompt_snapshot_before_v14_26,system_prompt}',
      'prompt_revision', s#>>'{prompt_snapshot_before_v14_26,revision}'),
    updated_at = now()
  where tenant_id = t;
end $$;

commit;
