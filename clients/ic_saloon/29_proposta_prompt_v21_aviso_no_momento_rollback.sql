-- Reverte a proposta 29: restaura o prompt v19 literal, se o v21 aplicado ainda está como foi gravado.
begin;

do $rollback$
declare
  v_id constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_current public.tenant_settings%rowtype;
  v_backup jsonb;
begin
  select s.* into v_current
  from public.tenant_settings s
  join public.tenants t on t.id = s.tenant_id and t.slug = 'ic_salon'
  where s.tenant_id = v_id
  for update of s;

  if not found or v_current.settings->>'prompt_revision' is distinct from 'ic_salon_recepcao_v21_aviso_no_momento' then
    return;
  end if;

  v_backup := v_current.settings->'salon_v21_rollback';
  if jsonb_typeof(v_backup) is distinct from 'object'
    or md5(v_current.settings->>'system_prompt') is distinct from v_backup->>'applied_prompt_md5'
    or md5(v_current.settings->>'system_prompt_v19_backup') is distinct from v_backup->>'previous_prompt_md5' then
    raise exception 'IC_SALON_V21_ROLLBACK_STATE_CHANGED';
  end if;

  update public.tenant_settings
  set settings = (v_current.settings - 'system_prompt_v19_backup' - 'salon_v21_rollback') || jsonb_build_object(
        'prompt_revision', v_backup->>'previous_revision',
        'system_prompt', v_current.settings->>'system_prompt_v19_backup'
      ),
      updated_at = now()
  where tenant_id = v_id;
end
$rollback$;

commit;
