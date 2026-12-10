-- ARTE BRONZE: desfaz 08_combo_e_coleta.sql (volta o prompt da v2.3).

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v2_4_combo'
     or not (v_settings ? 'arte_bronze_v24_rollback') then
    raise exception 'ARTE_BRONZE_V24_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  update public.tenant_settings
  set settings = (settings - 'arte_bronze_v24_rollback') || jsonb_build_object(
        'system_prompt', v_settings->'arte_bronze_v24_rollback'->'system_prompt',
        'prompt_revision', 'arte_bronze_recepcao_v2_3_revisado')
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
