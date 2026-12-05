-- ARTE BRONZE: desfaz 07_prompt_revisado.sql (volta à v2.2: prompt, pagamento, textos e notas do catálogo).

begin;

do $$
declare
  v_settings jsonb;
  v_backup jsonb;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v2_3_revisado'
     or not (v_settings ? 'arte_bronze_v23_rollback') then
    raise exception 'ARTE_BRONZE_V23_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_backup := v_settings->'arte_bronze_v23_rollback';
  update public.tenant_settings
  set settings = (settings - 'arte_bronze_v23_rollback') || jsonb_build_object(
        'system_prompt', v_backup->'system_prompt',
        'payment', v_backup->'payment',
        'appointment_request', v_backup->'appointment_request',
        'fallback_message', v_backup->'fallback_message',
        'price_rejection_template', v_backup->'price_rejection_template',
        'prompt_revision', 'arte_bronze_recepcao_v2_2_sinal')
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog
set notes = replace(notes, 'a equipe informa o valor do sinal', 'a Thaís informa o valor do sinal'), updated_at = now()
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and notes like '%a equipe informa o valor do sinal%';

notify pgrst, 'reload schema';

commit;
