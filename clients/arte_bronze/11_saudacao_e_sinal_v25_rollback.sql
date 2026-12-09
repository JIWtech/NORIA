-- Rollback de 11_saudacao_e_sinal_v25.sql para Arte Bronze (aplicada em produção em 09/12/2026).
-- Restaura o estado imediatamente anterior guardado em arte_bronze_v25_rollback. Só vale com o v2.5 no ar: com o v2.6,
-- rode antes 12_flyers_arte_bronze_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_rb jsonb;
  v_restored jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v2_5_saudacao_sinal'
     or not (v_settings ? 'arte_bronze_v25_rollback') then
    raise exception 'ARTE_BRONZE_V25_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  v_rb := v_settings->'arte_bronze_v25_rollback';

  v_restored := (v_settings - 'arte_bronze_v25_rollback' - 'first_contact_greeting') || jsonb_build_object(
    'system_prompt', v_rb->'system_prompt',
    'prompt_revision', v_rb->'prompt_revision',
    'payment', v_rb->'payment',
    'appointment_request', v_rb->'appointment_request'
  );

  update public.tenant_settings
  set settings = v_restored,
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
