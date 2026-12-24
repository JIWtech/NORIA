-- Reverte a proposta 34: restaura o prompt v22 literal, se a v23 aplicada ainda está como foi gravada.
begin;

do $rollback$
declare
  v_id constant uuid := '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  v_row public.tenant_settings%rowtype;
  v_backup jsonb;
begin
  select s.* into v_row
  from public.tenant_settings s
  where s.tenant_id = v_id
  for update of s;

  if not found or v_row.settings->>'prompt_revision' is distinct from 'ic_salon_recepcao_v23_horario_do_cadastro' then
    return;
  end if;
  v_backup := v_row.settings->'salon_v23_rollback';
  if jsonb_typeof(v_backup) is distinct from 'object'
    or md5(v_row.settings->>'system_prompt') is distinct from v_backup->>'applied_prompt_md5' then
    raise exception 'IC_SALON_V23_ROLLBACK_STATE_CHANGED';
  end if;

  update public.tenant_settings
  set settings = (v_row.settings - 'salon_v23_rollback') || jsonb_build_object(
        'system_prompt', v_backup->>'system_prompt',
        'prompt_revision', v_backup->>'prompt_revision'
      ),
      updated_at = now()
  where tenant_id = v_id;
end
$rollback$;

commit;
