-- ARTE BRONZE: desfaz 05_sinal_combos_horarios_black.sql (volta ao v2: prompt, pagamento, sem date_hours, notas dos combos).

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v2_1_black'
     or not (v_settings ? 'arte_bronze_v21_rollback') then
    raise exception 'ARTE_BRONZE_V21_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  update public.tenant_settings
  set business_hours = business_hours - 'date_hours',
      settings = (settings - 'arte_bronze_v21_rollback') || jsonb_build_object(
        'system_prompt', v_settings->'arte_bronze_v21_rollback'->'system_prompt',
        'payment', v_settings->'arte_bronze_v21_rollback'->'payment',
        'business_hours', (settings->'business_hours') - 'date_hours',
        'prompt_revision', 'arte_bronze_recepcao_v2_divulgacao')
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog c
set notes = v.notes, updated_at = now()
from (values
  ('combo_chora_boy_express', 'Promoção Black até 10/12: R$ 90,00 (valor regular R$ 100,00). Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 'Promoção Black até 10/12: R$ 150,00 (valor regular R$ 160,00). Pode ser parcelado em até 2x.')
) as v(external_id, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

notify pgrst, 'reload schema';

commit;
