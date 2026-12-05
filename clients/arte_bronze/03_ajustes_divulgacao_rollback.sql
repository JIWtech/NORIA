-- ARTE BRONZE: desfaz 03_ajustes_divulgacao.sql (volta ao prompt v1, aos fatos e ao pagamento anteriores e ao catálogo do v1).
-- Só funciona com o v2 aplicado e o backup arte_bronze_v2_rollback presente.

begin;

do $$
declare
  v_settings jsonb;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v2_divulgacao'
     or not (v_settings ? 'arte_bronze_v2_rollback') then
    raise exception 'ARTE_BRONZE_V2_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  update public.tenant_settings
  set settings = (settings - 'arte_bronze_v2_rollback') || jsonb_build_object(
        'system_prompt', v_settings->'arte_bronze_v2_rollback'->'system_prompt',
        'business_facts', v_settings->'arte_bronze_v2_rollback'->'business_facts',
        'payment', v_settings->'arte_bronze_v2_rollback'->'payment',
        'prompt_revision', 'arte_bronze_recepcao_v1')
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

delete from public.tenant_service_catalog
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and external_id = 'manutencao_maquina_360';

update public.tenant_service_catalog c
set price = v.price, name = v.name, description = v.description, estimated_hours = v.estimated_hours, notes = v.notes,
    updated_at = now()
from (values
  ('maquina_express', 'Máquina Express', 70.00, 2.5,
   'Duração: 2h30. Montagem do biquíni, produto ativador no corpo todo e bronze na máquina Express.',
   'Valor fixo de R$ 70,00. Sinal de R$ 20,00 por vaga para reservar.'),
  ('maquina_360', 'Máquina 360', 130.00, 1.5,
   'Duração: 1h30. Serviço em destaque 🏆: atendimento individual, montagem do biquíni, produto ativador no corpo todo e bronze na máquina 360.',
   'Valor fixo de R$ 130,00. Sinal de R$ 50,00 para reservar.'),
  ('combo_chora_boy_express', 'Combo Chora Boy Express', 100.00, 3.5,
   'Duração: 3h30. Combo Chora Boy na máquina Express.',
   'Valor fixo de R$ 100,00. Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 'Combo Chora Boy 360', 160.00, 2.5,
   'Duração: 2h30. Combo Chora Boy na máquina 360 🏆.',
   'Valor fixo de R$ 160,00. Pode ser parcelado em até 2x.'),
  ('promocao_amigas_maquina_express', 'Promoção das amigas: Máquina Express', 60.00, 2.5,
   'Máquina Express para amigas que vêm juntas. Valor por pessoa.',
   'R$ 60,00 por pessoa.'),
  ('promocao_amigas_combo_chora_boy_express', 'Promoção das amigas: Combo Chora Boy Express', 90.00, 3.5,
   'Combo Chora Boy Express para amigas que vêm juntas. Valor por pessoa.',
   'R$ 90,00 por pessoa.'),
  ('manutencao', 'Manutenção', 50.00, null,
   'Retorno de 3 a 15 dias depois da sessão.',
   'Valor fixo de R$ 50,00 para retorno de 3 a 15 dias.'),
  ('clareamento_pelos', 'Clareamento dos pelos', 25.00, null,
   'Clareamento dos pelos do corpo.',
   'Valor fixo de R$ 25,00.'),
  ('intensificacao', 'Intensificação', 30.00, null,
   'Intensificação do bronze. É a única opção para gestantes.',
   'Valor fixo de R$ 30,00.')
) as v(external_id, name, price, estimated_hours, description, notes)
where c.tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and c.external_id = v.external_id;

notify pgrst, 'reload schema';

commit;
