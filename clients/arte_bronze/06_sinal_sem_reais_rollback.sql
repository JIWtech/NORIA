-- ARTE BRONZE: desfaz 06_sinal_sem_reais.sql (volta à v2.1: prompt, pagamento e notas do catálogo).

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v2_2_sinal'
     or not (v_settings ? 'arte_bronze_v22_rollback') then
    raise exception 'ARTE_BRONZE_V22_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  update public.tenant_settings
  set settings = (settings - 'arte_bronze_v22_rollback') || jsonb_build_object(
        'system_prompt', v_settings->'arte_bronze_v22_rollback'->'system_prompt',
        'payment', v_settings->'arte_bronze_v22_rollback'->'payment',
        'prompt_revision', 'arte_bronze_recepcao_v2_1_black')
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog c
set notes = v.notes, updated_at = now()
from (values
  ('maquina_express', 'Promoção Black até 10/12: R$ 60,00 (valor regular R$ 70,00). Sinal de R$ 20,00 por vaga para reservar.'),
  ('maquina_360', 'Promoção Black até 10/12: R$ 110,00 (valor regular R$ 130,00). Sinal de R$ 50,00 para reservar.'),
  ('combo_chora_boy_express', 'Promoção Black até 10/12: R$ 90,00 (valor regular R$ 100,00). Sinal de 30%: R$ 27,00. Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 'Promoção Black até 10/12: R$ 150,00 (valor regular R$ 160,00). Sinal de 30%: R$ 45,00. Pode ser parcelado em até 2x.'),
  ('promocao_amigas_maquina_express', 'Promoção Black até 10/12: R$ 50,00 por pessoa (valor regular R$ 60,00).'),
  ('promocao_amigas_combo_chora_boy_express', 'Promoção Black até 10/12: R$ 80,00 por pessoa (valor regular R$ 90,00).')
) as v(external_id, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

notify pgrst, 'reload schema';

commit;
