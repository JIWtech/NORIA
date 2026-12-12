-- Rollback de 19_intensificacao_maquina_equipe.sql: volta o prompt e a revisão da v3.2.

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_3_intensificacao_maquina'
     or not (v_settings ? 'arte_bronze_v33_rollback') then
    raise exception 'ARTE_BRONZE_V33_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  update public.tenant_settings
  set settings = (v_settings - 'arte_bronze_v33_rollback') || (v_settings->'arte_bronze_v33_rollback'),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
