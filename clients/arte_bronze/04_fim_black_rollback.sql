-- ARTE BRONZE: desfaz 04_fim_black.sql (volta a Black: prompt anterior, v2.3 ou v2.4, preços e notas da Black e manutenção da 360
-- ativa com a nota do 09). Usar só para corrigir um erro do 04: a promoção acabou em 10/12.
-- O prompt anterior vem de settings.arte_bronze_v3_rollback, gravado pelo 04. Preços e notas são os de 06/12/2026.
-- 09/12/2026: o 04 também grava o business_hours anterior (sem extra_hours) e muda a manutenção do Combo 360; os dois
-- voltam aqui (R$ 130,00, conferido em produção, leitura, 09/12).

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_pos_black'
     or not (v_settings ? 'arte_bronze_v3_rollback') then
    raise exception 'ARTE_BRONZE_FIM_BLACK_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  update public.tenant_settings
  set settings = (settings - 'arte_bronze_v3_rollback') || jsonb_build_object(
        'system_prompt', v_settings->'arte_bronze_v3_rollback'->'system_prompt',
        -- Revisão gravada pelo 04 (v2.3 ou v2.4); 04 antigo, sem ela, era sempre o v2.3.
        'prompt_revision', coalesce(v_settings->'arte_bronze_v3_rollback'->>'prompt_revision', 'arte_bronze_recepcao_v2_3_revisado')),
      business_hours = case when v_settings->'arte_bronze_v3_rollback' ? 'business_hours'
        then v_settings->'arte_bronze_v3_rollback'->'business_hours' else business_hours - 'extra_hours' end
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

update public.tenant_service_catalog c
set price = v.price, notes = v.notes, active = true, updated_at = now()
from (values
  ('maquina_express', 60.00, 'Valor da promoção Black, válido até 10/12. Exige sinal por vaga para reservar; a equipe informa o valor do sinal.'),
  ('maquina_360', 110.00, 'Valor da promoção Black, válido até 10/12. Exige sinal para reservar; a equipe informa o valor do sinal.'),
  ('combo_chora_boy_express', 90.00, 'Valor da promoção Black, válido até 10/12. Sinal de 30% do valor. Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 150.00, 'Valor da promoção Black, válido até 10/12. Sinal de 30% do valor. Pode ser parcelado em até 2x.'),
  ('promocao_amigas_maquina_express', 50.00, 'Valor por pessoa da promoção Black, válido até 10/12.'),
  ('promocao_amigas_combo_chora_boy_express', 80.00, 'Valor por pessoa da promoção Black, válido até 10/12.'),
  ('manutencao_maquina_360', 90.00, 'Valor da promoção Black, válido até 10/12, para retorno de 3 a 15 dias.'),
  ('manutencao_combo_chora_boy_360', 130.00, 'Valor fixo de R$ 130,00 para retorno de 3 a 15 dias.')
) as v(external_id, price, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

notify pgrst, 'reload schema';

commit;
