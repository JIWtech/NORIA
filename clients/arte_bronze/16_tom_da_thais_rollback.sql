-- Rollback de 16_tom_da_thais.sql: volta o prompt, a revisão e os textos fixos da v3 (arte_bronze_recepcao_v3_pos_black).
-- Os objetos payment e appointment_request voltam inteiros, como estavam antes da 16.

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_1_tom_thais'
     or not (v_settings ? 'arte_bronze_v31_rollback') then
    raise exception 'ARTE_BRONZE_V31_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  update public.tenant_settings
  set settings = (v_settings - 'arte_bronze_v31_rollback') || (v_settings->'arte_bronze_v31_rollback'),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
