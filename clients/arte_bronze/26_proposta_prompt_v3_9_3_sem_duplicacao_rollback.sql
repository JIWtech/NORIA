-- Reverte a proposta 26: restaura prompt, revisão, dica do flyer tabela_precos e as datas de fim de ano, se o prompt aplicado
-- ainda está como foi gravado. Horário e flyers só voltam se ninguém os mudou depois; senão, aborta.
begin;

do $rollback$
declare
  v_id constant uuid := 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
  v_dates constant text[] := array['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'];
  v_row public.tenant_settings%rowtype;
  v_backup jsonb;
  v_flyers jsonb;
begin
  select s.* into v_row
  from public.tenant_settings s
  where s.tenant_id = v_id
  for update of s;

  if not found or v_row.settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_9_3_sem_duplicacao' then
    return;
  end if;
  v_backup := v_row.settings->'arte_bronze_v393_rollback';
  -- Flyers atuais com a dica antiga da tabela: iguais aos guardados quando ninguém mexeu.
  select jsonb_agg(case when f.item->>'id' = 'tabela_precos'
      then f.item || jsonb_build_object('trigger_hint', (select b->>'trigger_hint' from jsonb_array_elements(v_backup->'flyers') b where b->>'id' = 'tabela_precos'))
      else f.item end order by f.ordem) into v_flyers
  from jsonb_array_elements(v_row.settings->'flyers') with ordinality as f(item, ordem);
  if jsonb_typeof(v_backup) is distinct from 'object'
    or md5(v_row.settings->>'system_prompt') is distinct from v_backup->>'applied_prompt_md5'
    or v_flyers is distinct from v_backup->'flyers'
    or jsonb_set(v_row.business_hours, '{date_hours}', (v_row.business_hours->'date_hours') - v_dates) is distinct from v_backup->'business_hours_column'
    or jsonb_set(v_row.settings->'business_hours', '{date_hours}', (v_row.settings->'business_hours'->'date_hours') - v_dates) is distinct from v_backup->'business_hours' then
    raise exception 'ARTE_BRONZE_V393_ROLLBACK_STATE_CHANGED';
  end if;

  update public.tenant_settings
  set business_hours = v_backup->'business_hours_column',
      settings = (v_row.settings - 'arte_bronze_v393_rollback') || jsonb_build_object(
        'system_prompt', v_backup->>'system_prompt',
        'prompt_revision', v_backup->>'prompt_revision',
        'business_hours', v_backup->'business_hours',
        'flyers', v_backup->'flyers'
      ),
      updated_at = now()
  where tenant_id = v_id;
end
$rollback$;

commit;
