-- ARTE BRONZE: desfaz 24_agendamento_sempre_com_texto.sql (volta o prompt e a revisão anteriores).

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_9_2_agendamento_com_texto'
     or not (v_settings ? 'arte_bronze_texto_rollback') then
    raise exception 'ARTE_BRONZE_TEXTO_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  update public.tenant_settings
  set settings = (settings - 'arte_bronze_texto_rollback') || jsonb_build_object(
        'system_prompt', v_settings->'arte_bronze_texto_rollback'->'system_prompt',
        'prompt_revision', v_settings->'arte_bronze_texto_rollback'->'prompt_revision')
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
