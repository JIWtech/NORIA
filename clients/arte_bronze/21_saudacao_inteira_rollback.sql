-- Rollback de 21_saudacao_inteira.sql: volta o prompt e a revisão da v3.4.

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_5_saudacao_inteira'
     or not (v_settings ? 'arte_bronze_v35_rollback') then
    raise exception 'ARTE_BRONZE_V35_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  update public.tenant_settings
  set settings = (v_settings - 'arte_bronze_v35_rollback') || (v_settings->'arte_bronze_v35_rollback'),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
