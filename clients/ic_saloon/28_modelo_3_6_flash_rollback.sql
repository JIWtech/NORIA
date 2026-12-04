-- Rollback da 28: volta o redator do I&C Salon ao modelo anterior e tira os níveis de raciocínio.
-- Só age se o modelo e os níveis ainda forem os aplicados pela 28; sem a marca, não há o que reverter.
begin;

do $migration$
declare
  v_id constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_current public.tenant_settings%rowtype;
begin
  select s.* into v_current
  from public.tenant_settings s
  join public.tenants t on t.id = s.tenant_id and t.slug = 'ic_salon'
  where s.tenant_id = v_id
  for update of s;

  if not found then
    raise exception 'IC_SALON_MODELO_TENANT_NOT_FOUND';
  end if;
  if not (v_current.settings ? 'ic_salon_modelo_rollback') then
    return;
  end if;
  if v_current.settings->>'ai_model' is distinct from 'gemini-3.6-flash'
    or v_current.settings->>'ai_thinking_level' is distinct from 'low'
    or v_current.settings->>'review_thinking_level' is distinct from 'medium'
    or coalesce(v_current.settings->'ic_salon_modelo_rollback'->>'previous_ai_model', '') = '' then
    raise exception 'IC_SALON_MODELO_ROLLBACK_STATE_CHANGED';
  end if;

  update public.tenant_settings
  set settings = (v_current.settings - 'ai_thinking_level' - 'review_thinking_level' - 'ic_salon_modelo_rollback')
        || jsonb_build_object('ai_model', v_current.settings->'ic_salon_modelo_rollback'->>'previous_ai_model'),
      updated_at = now()
  where tenant_id = v_id;
end
$migration$;

commit;
