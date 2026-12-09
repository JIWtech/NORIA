-- Rollback de 14_promocao_do_mes_com_flyer.sql: volta prompt, revisão e flyers da v2.6.
-- Se a 04 já tiver rodado, rode antes 04_fim_black_rollback.sql: a 04 parte do prompt da v2.7.

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v2_7_promocao_com_flyer'
     or not (v_settings ? 'arte_bronze_v27_rollback') then
    raise exception 'ARTE_BRONZE_V27_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  update public.tenant_settings
  set settings = (v_settings - 'arte_bronze_v27_rollback') || (v_settings->'arte_bronze_v27_rollback'),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
