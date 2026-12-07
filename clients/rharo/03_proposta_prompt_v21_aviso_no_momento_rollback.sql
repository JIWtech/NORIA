-- Reverte a proposta 03 do Rharo: restaura o prompt v20 literal, se o v21 aplicado ainda está como foi gravado.
begin;

do $rollback$
declare
  v_id constant uuid := 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
  v_current public.tenant_settings%rowtype;
  v_backup jsonb;
begin
  select s.* into v_current
  from public.tenant_settings s
  join public.tenants t on t.id = s.tenant_id and t.slug = 'rharo'
  where s.tenant_id = v_id
  for update of s;

  if not found or v_current.settings->>'prompt_revision' is distinct from 'rharo_recepcao_v21_aviso_no_momento' then
    return;
  end if;

  v_backup := v_current.settings->'rharo_v21_rollback';
  if jsonb_typeof(v_backup) is distinct from 'object'
    or md5(v_current.settings->>'system_prompt') is distinct from v_backup->>'applied_prompt_md5'
    or md5(v_current.settings->>'system_prompt_v20_backup') is distinct from v_backup->>'previous_prompt_md5' then
    raise exception 'RHARO_V21_ROLLBACK_STATE_CHANGED';
  end if;

  update public.tenant_settings
  set settings = (v_current.settings - 'system_prompt_v20_backup' - 'rharo_v21_rollback') || jsonb_build_object(
        'prompt_revision', v_backup->>'previous_revision',
        'system_prompt', v_current.settings->>'system_prompt_v20_backup'
      ),
      updated_at = now()
  where tenant_id = v_id;
end
$rollback$;

commit;
