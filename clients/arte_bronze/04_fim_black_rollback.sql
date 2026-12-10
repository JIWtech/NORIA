-- ARTE BRONZE: desfaz 04_fim_black.sql (volta à v2.8 com os preços da Black). Usar só para corrigir um erro do 04: a promoção
-- acaba em 10/12/2026 e, depois dela, os preços que voltam aqui estão vencidos.
-- Prompt, revisão, flyers e horário vêm de settings.arte_bronze_v3_rollback; preços e notas são os de produção em 10/12/2026.

begin;

do $$
declare
  v_settings jsonb;
  v_backup jsonb;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  v_backup := v_settings->'arte_bronze_v3_rollback';
  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_pos_black' or v_backup is null then
    raise exception 'ARTE_BRONZE_FIM_BLACK_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  update public.tenant_settings
  set settings = (settings - 'arte_bronze_v3_rollback') || (v_backup - 'business_hours'),
      business_hours = v_backup->'business_hours',
      updated_at = now()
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

delete from public.tenant_service_catalog
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and external_id in ('acrescimo_horario_extra', 'intensificacao_maquina');

notify pgrst, 'reload schema';

commit;
