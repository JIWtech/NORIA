-- Rollback de 22_flyers_da_confirmacao.sql: a confirmação volta a mandar só o aviso importante, endereço e aviso voltam às
-- imagens anteriores e os dois flyers novos saem da lista. As 4 imagens novas podem ficar no Storage: sem a 22, nada aponta
-- para elas. Serve com o roteador novo ou com o anterior: o novo também aceita um id só.

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if not (coalesce(v_settings, '{}'::jsonb) ? 'arte_bronze_v36_rollback') then
    raise exception 'ARTE_BRONZE_V36_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  update public.tenant_settings
  set settings = (v_settings - 'arte_bronze_v36_rollback') || (v_settings->'arte_bronze_v36_rollback'),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
