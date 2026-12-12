-- Rollback de 17_flyer_tabela_dezembro_v3.sql: volta os flyers (tabela_precos com a imagem v2) e reativa a Intensificação de
-- máquina. A imagem v3 pode ficar no Storage: sem a 17, nada aponta para ela.

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if not (coalesce(v_settings, '{}'::jsonb) ? 'arte_bronze_v32_rollback') then
    raise exception 'ARTE_BRONZE_V32_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  update public.tenant_settings
  set settings = (v_settings - 'arte_bronze_v32_rollback') || (v_settings->'arte_bronze_v32_rollback'),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';

  update public.tenant_service_catalog
  set active = true, updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and external_id = 'intensificacao_maquina';
end $$;

notify pgrst, 'reload schema';

commit;
